import { randomBytes, randomInt, timingSafeEqual } from "crypto";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import {
  bodyError,
  circleNameError,
  clampTarget,
  cleanCircleName,
  cleanName,
  isActivated,
  nameError,
  type Role,
  type StepId,
} from "@/lib/activation";
import { DEFAULT_PUBLISHER_TARGET, DEFAULT_ROOM_TARGET } from "@/lib/constants";
import { toPublic, type Post, type PublicSession, type Session } from "@/lib/types";

const FILE = path.join(process.cwd(), "data", "sessions.json");
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const POST_GAP_MS = 2000;
const MAX_POSTS = 400;

type Db = { sessions: Session[] };

let chain: Promise<unknown> = Promise.resolve();

function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readDb(): Promise<Db> {
  try {
    const raw = await readFile(FILE, "utf8");
    const parsed = JSON.parse(raw) as Db;
    if (!parsed || !Array.isArray(parsed.sessions)) return { sessions: [] };
    return parsed;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { sessions: [] };
    throw error;
  }
}

async function writeDb(db: Db): Promise<void> {
  await mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(db));
  await rename(tmp, FILE);
}

function makeCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = "";
    for (let i = 0; i < 4; i += 1) code += ALPHABET[randomInt(ALPHABET.length)];
    if (!existing.has(code)) return code;
  }
  throw new Error("Could not allocate a room code.");
}

function tokensMatch(stored: string, given: string): boolean {
  const left = Buffer.from(stored);
  const right = Buffer.from(given);
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

export class StoreError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function createSession(input: {
  circleName: unknown;
  roomTarget: unknown;
  publisherTarget: unknown;
}): Promise<PublicSession> {
  const circleError = circleNameError(String(input.circleName ?? ""));
  if (circleError) throw new StoreError(400, circleError);
  const roomTarget = clampTarget(input.roomTarget, DEFAULT_ROOM_TARGET, 500);
  const publisherTarget = Math.min(
    roomTarget,
    clampTarget(input.publisherTarget, DEFAULT_PUBLISHER_TARGET, 500),
  );

  return locked(async () => {
    const db = await readDb();
    const session: Session = {
      code: makeCode(new Set(db.sessions.map((item) => item.code))),
      circleName: cleanCircleName(String(input.circleName)),
      roomTarget,
      publisherTarget,
      createdAt: Date.now(),
      participants: [],
      posts: [],
    };
    db.sessions.push(session);
    await writeDb(db);
    return toPublic(session);
  });
}

export async function getSession(code: string): Promise<PublicSession> {
  const db = await readDb();
  const session = db.sessions.find((item) => item.code === code.toUpperCase());
  if (!session) throw new StoreError(404, "No room with that code.");
  return toPublic(session);
}

export async function joinSession(input: {
  code: string;
  name: unknown;
  role: unknown;
}): Promise<{ token: string; participantId: string; session: PublicSession }> {
  const nameErr = nameError(String(input.name ?? ""));
  if (nameErr) throw new StoreError(400, nameErr);
  const role: Role = input.role === "publisher" ? "publisher" : input.role === "reader" ? "reader" : "reader";
  if (input.role !== "publisher" && input.role !== "reader") {
    throw new StoreError(400, "Choose publisher or reader.");
  }

  return locked(async () => {
    const db = await readDb();
    const session = db.sessions.find((item) => item.code === input.code.toUpperCase());
    if (!session) throw new StoreError(404, "No room with that code.");
    const now = Date.now();
    const participant = {
      id: randomBytes(8).toString("hex"),
      token: randomBytes(18).toString("hex"),
      name: cleanName(String(input.name)),
      role,
      steps: [] as StepId[],
      atLaptop: false,
      laptopAt: null,
      joinedAt: now,
      updatedAt: now,
    };
    session.participants.push(participant);
    await writeDb(db);
    return {
      token: participant.token,
      participantId: participant.id,
      session: toPublic(session),
    };
  });
}

function requireParticipant(session: Session, participantId: unknown, token: unknown) {
  if (typeof participantId !== "string" || typeof token !== "string") {
    throw new StoreError(401, "This phone is not in the room yet.");
  }
  const participant = session.participants.find((item) => item.id === participantId);
  if (!participant || !tokensMatch(participant.token, token)) {
    throw new StoreError(401, "This phone is not in the room yet.");
  }
  return participant;
}

export async function updateParticipant(input: {
  code: string;
  participantId: unknown;
  token: unknown;
  step?: unknown;
  on?: unknown;
  atLaptop?: unknown;
}): Promise<PublicSession> {
  return locked(async () => {
    const db = await readDb();
    const session = db.sessions.find((item) => item.code === input.code.toUpperCase());
    if (!session) throw new StoreError(404, "No room with that code.");
    const participant = requireParticipant(session, input.participantId, input.token);

    if (typeof input.atLaptop === "boolean") {
      if (participant.role !== "publisher") {
        throw new StoreError(400, "Readers stay on the phone. Publishers take the laptop.");
      }
      participant.atLaptop = input.atLaptop;
      participant.laptopAt = input.atLaptop ? Date.now() : null;
    }

    if (input.step !== undefined) {
      const step = input.step;
      const known = [
        "catalog",
        "forumer",
        "rln",
        "password",
        "active",
        "verified",
      ] as const;
      if (typeof step !== "string" || !known.includes(step as StepId)) {
        throw new StoreError(400, "Unknown step.");
      }
      if (participant.role !== "publisher") {
        throw new StoreError(400, "Readers do not register a membership.");
      }
      const id = step as StepId;
      const on = input.on !== false;
      if (on && !participant.steps.includes(id)) participant.steps.push(id);
      if (!on) participant.steps = participant.steps.filter((item) => item !== id);
      if (id === "active" && on) {
        participant.atLaptop = false;
        participant.laptopAt = null;
      }
    }

    participant.updatedAt = Date.now();
    await writeDb(db);
    return toPublic(session);
  });
}

export async function addPost(input: {
  code: string;
  participantId: unknown;
  token: unknown;
  body: unknown;
}): Promise<PublicSession> {
  const message = bodyError(String(input.body ?? ""));
  if (message) throw new StoreError(400, message);

  return locked(async () => {
    const db = await readDb();
    const session = db.sessions.find((item) => item.code === input.code.toUpperCase());
    if (!session) throw new StoreError(404, "No room with that code.");
    const participant = requireParticipant(session, input.participantId, input.token);
    const now = Date.now();
    const latest = [...session.posts].reverse().find((post) => post.participantId === participant.id);
    if (latest && now - latest.createdAt < POST_GAP_MS) {
      throw new StoreError(429, "Wait a second before the next note.");
    }
    const post: Post = {
      id: randomBytes(6).toString("hex"),
      participantId: participant.id,
      name: participant.name,
      role: participant.role,
      body: String(input.body).trim(),
      createdAt: now,
    };
    session.posts.push(post);
    if (session.posts.length > MAX_POSTS) {
      session.posts.splice(0, session.posts.length - MAX_POSTS);
    }
    await writeDb(db);
    return toPublic(session);
  });
}

export function sessionCsv(session: PublicSession): string {
  const header = ["name", "role", "joined", "at_laptop", "active", "steps"];
  const lines = session.participants.map((person) =>
    [
      person.name,
      person.role,
      new Date(person.joinedAt).toISOString(),
      person.atLaptop ? "yes" : "no",
      isActivated(person.steps) ? "yes" : "no",
      person.steps.join("|"),
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...lines].join("\n");
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}
