import { base64ToBytes, fromHex, toHex } from "./bytes.ts";
import { ForumerError } from "./errors.ts";
import type {
  Disclosure,
  ForumerPost,
  MediaRef,
  PostKind,
  ProtocolConstants,
  SignedReply,
  SignReplyInput,
} from "./types.ts";

// JSON ferry to the WASM build of forumer_core (public/forumer-engine.js).
// The seed stays in this page. This file does not implement wire format,
// signatures, or proof of work.

type EnginePost = {
  version: number;
  kind: PostKind;
  forum: string;
  root: string;
  parent: string;
  title: string;
  body: string;
  domains: string[];
  media?: MediaRef[];
  timestampMs: number;
  publicKeyHex: string;
  disclosure: Disclosure;
  alias: string;
  showFingerprint: boolean;
  powBits: number;
  nonceHex: string;
  signatureHex: string;
  id: string;
};

type Pending = {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
};

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function failAll(error: Error) {
  for (const slot of pending.values()) slot.reject(error);
  pending.clear();
  worker = null;
}

function engine(): Worker {
  if (typeof Worker === "undefined") {
    throw new ForumerError("The Forumer engine runs in the browser.", 500);
  }
  if (worker) return worker;
  const next = new Worker("/forumer-worker.js");
  next.onmessage = (event: MessageEvent<{ id?: number; text?: string; error?: string }>) => {
    const id = event.data?.id;
    if (typeof id !== "number") return;
    const slot = pending.get(id);
    if (!slot) return;
    pending.delete(id);
    if (event.data.error) {
      slot.reject(new ForumerError(event.data.error, 500));
      return;
    }
    slot.resolve(read(event.data.text ?? ""));
  };
  next.onerror = () => {
    failAll(new ForumerError("The Forumer engine did not start.", 500));
  };
  worker = next;
  return next;
}

function read(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ForumerError("The Forumer engine could not read that.", 500);
  }
  if (!parsed || typeof parsed !== "object") throw new ForumerError("The Forumer engine could not read that.", 500);
  const record = parsed as Record<string, unknown>;
  if (record.ok !== true) {
    const message = typeof record.error === "string" ? record.error : "The Forumer engine rejected that.";
    const status = typeof record.status === "number" ? record.status : 400;
    throw new ForumerError(message, status);
  }
  return record;
}

function call(op: string, input: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      engine().postMessage({ id, request: JSON.stringify({ op, ...input }) });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new ForumerError("The Forumer engine did not start.", 500));
    }
  });
}

function asEnginePost(value: unknown): EnginePost {
  if (!value || typeof value !== "object") throw new ForumerError("That message is not a Forumer post.");
  return value as EnginePost;
}

function postFromEngine(raw: EnginePost): ForumerPost {
  return {
    version: raw.version,
    kind: raw.kind,
    forum: raw.forum,
    root: raw.root,
    parent: raw.parent,
    title: raw.title,
    body: raw.body,
    domains: raw.domains,
    media: raw.media ?? [],
    timestampMs: raw.timestampMs,
    publicKey: fromHex(raw.publicKeyHex),
    disclosure: raw.disclosure,
    alias: raw.alias,
    showFingerprint: raw.showFingerprint,
    powBits: raw.powBits,
    nonce: fromHex(raw.nonceHex),
    signature: fromHex(raw.signatureHex),
    id: raw.id,
  };
}

let cached: ProtocolConstants | null = null;

async function protocolConstants(): Promise<ProtocolConstants> {
  if (!cached) cached = (await call("constants")) as unknown as ProtocolConstants;
  return cached;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function isLowerHex(value: string, size: number): boolean {
  return value.length === size && /^[0-9a-f]+$/.test(value);
}

function presentation(input: { disclosure?: Disclosure; alias?: string }): void {
  if ((input.disclosure ?? "persona") !== "alias") return;
  const name = (input.alias ?? "").trim();
  if (!name || byteLength(name) > 32) throw new ForumerError("That name is empty or longer than Forumer allows.");
}

export async function publicKeyFromSeed(seed: Uint8Array): Promise<Uint8Array> {
  const result = await call("publicKey", { seedHex: toHex(seed) });
  return fromHex(String(result.publicKeyHex));
}

export async function fingerprint(publicKey: Uint8Array): Promise<string> {
  const result = await call("fingerprint", { publicKeyHex: toHex(publicKey) });
  return String(result.fingerprint);
}

export async function signPersonaReply(input: SignReplyInput): Promise<SignedReply> {
  const body = input.body.trim();
  if (!body) throw new ForumerError("Write a comment.");
  const limits = await protocolConstants();
  if (byteLength(body) > limits.maxBodyBytes) throw new ForumerError("That comment is over Forumer's size limit.");
  if (!isLowerHex(input.root, 32) || !isLowerHex(input.parent, 32)) {
    throw new ForumerError("A comment has to name the topic it answers.");
  }
  presentation(input);
  const result = await call("sign", {
    kind: "reply",
    body,
    root: input.root,
    parent: input.parent,
    timestampMs: input.timestampMs,
    seedHex: toHex(input.seed),
    disclosure: input.disclosure ?? "persona",
    alias: input.alias ?? "",
    ...(input.powBits === undefined ? {} : { powBits: input.powBits }),
  });
  const post = postFromEngine(asEnginePost(result.post));
  return {
    id: String(result.id || post.id),
    author: String(result.author || ""),
    wire: base64ToBytes(String(result.wireBase64)),
    post,
  };
}
