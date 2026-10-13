// Forumer envelopes, matched to forumer_core (bristinWild/forumer, protocol 0.2.x).
//
// canonical = JSON of every field except nonce, sig, and id
//             keys sorted, no whitespace (nlohmann::json::dump)
// work      = BLAKE2b-256(canonical || nonce) has >= powBits leading zero bits
// sig       = Ed25519 over canonical || nonce
// id        = hex(BLAKE2b-128(canonical || nonce || sig))
// wire      = {"env":"<envelope json>","t":"post","v":1}

import { ed25519 } from "@noble/curves/ed25519.js";
import { blake2b } from "@noble/hashes/blake2.js";

export const CONTENT_TOPIC = "/forumer/3/public/proto";
export const CLUSTER_ID = 3;
export const SHARD_ID = 4;
export const PUBSUB_TOPIC = "/waku/2/rs/3/4";
export const FORUM = "public";
export const PERSONA_POW_BITS = 16;
export const ANONYMOUS_POW_BITS = 20;
export const MAX_BODY_BYTES = 10_000;
export const MAX_ENVELOPE_BYTES = 16 * 1024;
export const MAX_WIRE_BYTES = 24 * 1024;
export const MAX_FUTURE_MS = 10 * 60 * 1000;
export const MAX_PAST_MS = 15 * 60 * 1000;
export const ID_HEX_LENGTH = 32;

const NONCE_BYTES = 8;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export class ForumerError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ForumerError";
    this.status = status;
  }
}

export type Disclosure = "persona" | "alias" | "anonymous";
export type PostKind = "post" | "reply";

export type MediaRef = {
  cid: string;
  mime: string;
  size: number;
  sha256: string;
};

export type ForumerPost = {
  version: number;
  kind: PostKind;
  forum: string;
  root: string;
  parent: string;
  title: string;
  body: string;
  domains: string[];
  media: MediaRef[];
  timestampMs: number;
  publicKey: Uint8Array;
  disclosure: Disclosure;
  alias: string;
  showFingerprint: boolean;
  powBits: number;
  nonce: Uint8Array;
  signature: Uint8Array;
  id: string;
};

export type FeedTopic = {
  id: string;
  title: string;
  body: string;
  author: string;
  domains: string[];
  timestampMs: number;
};

export type FeedReply = {
  id: string;
  root: string;
  parent: string;
  body: string;
  author: string;
  timestampMs: number;
};

export type StoreArchive = {
  state: "asking" | "done" | "empty" | "unreachable";
  messages: number;
  posts: number;
  peer: string;
  error?: string;
};

export type FeedResponse = {
  status: "ok" | "empty" | "unreachable";
  error?: string;
  syncing?: boolean;
  archive?: StoreArchive;
  fetchedAt: number;
  topics: FeedTopic[];
  replies: FeedReply[];
};

export type SignedReply = {
  id: string;
  author: string;
  wire: Uint8Array;
  post: ForumerPost;
};

type Json = string | number | boolean | Json[] | { [key: string]: Json };

export function publicKeyFromSeed(seed: Uint8Array): Uint8Array {
  if (seed.length !== 32) throw new ForumerError("A persona seed is 32 bytes.");
  return ed25519.getPublicKey(seed);
}

export function fingerprint(publicKey: Uint8Array): string {
  const hash = blake2b(publicKey, { dkLen: 16 });
  let bits = BigInt(0);
  for (let i = 0; i < 5; i++) bits = (bits << BigInt(8)) | BigInt(hash[i] ?? 0);
  let out = "fr:";
  for (let i = 7; i >= 0; i--) {
    out += CROCKFORD[Number((bits >> BigInt(i * 5)) & BigInt(0x1f))];
    if (i === 4) out += "-";
  }
  return out;
}

export function authorDisplay(post: Pick<ForumerPost, "publicKey" | "disclosure" | "alias" | "showFingerprint">): string {
  const fp = fingerprint(post.publicKey);
  if (post.disclosure === "anonymous") return "Anonymous";
  if (post.disclosure === "alias") return post.showFingerprint ? `${post.alias} · ${fp}` : post.alias;
  return fp;
}

export function toFeedTopic(post: ForumerPost): FeedTopic {
  return {
    id: post.id,
    title: post.title,
    body: post.body,
    author: authorDisplay(post),
    domains: post.domains,
    timestampMs: post.timestampMs,
  };
}

export function toFeedReply(post: ForumerPost): FeedReply {
  return {
    id: post.id,
    root: post.root,
    parent: post.parent,
    body: post.body,
    author: authorDisplay(post),
    timestampMs: post.timestampMs,
  };
}

export function normalizeDomains(raw: string[]): string[] {
  const out: string[] = [];
  for (const tag of raw) {
    let clean = "";
    let pendingDash = false;
    for (const ch of tag) {
      const code = ch.codePointAt(0) ?? 0;
      if (code > 0xffff) continue;
      const space = code === 32 || (code >= 9 && code <= 13);
      if (space || ch === "-" || ch === "_") {
        pendingDash = clean.length > 0;
      } else if (code < 128 && ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122))) {
        if (pendingDash) clean += "-";
        pendingDash = false;
        clean += ch.toLowerCase();
      }
    }
    if (clean.length < 2 || clean.length > 32) continue;
    if (out.includes(clean)) continue;
    out.push(clean);
    if (out.length === 3) break;
  }
  return out;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function byteLength(text: string): number {
  return utf8(text).length;
}

function dumpString(value: string): string {
  let out = '"';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0xd800 && code <= 0xdfff) throw new ForumerError("The comment is not valid text.");
    if (code === 0x08) out += "\\b";
    else if (code === 0x09) out += "\\t";
    else if (code === 0x0a) out += "\\n";
    else if (code === 0x0c) out += "\\f";
    else if (code === 0x0d) out += "\\r";
    else if (code === 0x22) out += '\\"';
    else if (code === 0x5c) out += "\\\\";
    else if (code <= 0x1f) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return `${out}"`;
}

function dump(value: Json): string {
  if (typeof value === "string") return dumpString(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new ForumerError("The envelope has a number Forumer would not sign.");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => dump(item)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${dumpString(key)}:${dump(value[key] ?? "")}`).join(",")}}`;
}

function canonicalValue(post: ForumerPost): Json {
  return {
    v: post.version,
    kind: post.kind,
    forum: post.forum,
    root: post.root,
    parent: post.parent,
    title: post.title,
    body: post.body,
    domains: post.domains,
    media: post.media.map((item) => ({
      cid: item.cid,
      mime: item.mime,
      size: item.size,
      sha256: item.sha256,
    })),
    ts: post.timestampMs,
    pk: toBase64Url(post.publicKey),
    disc: post.disclosure,
    alias: post.alias,
    fp: post.showFingerprint,
    pow: post.powBits,
  };
}

export function canonicalJson(post: ForumerPost): string {
  return dump(canonicalValue(post));
}

function envelopeValue(post: ForumerPost): Json {
  return {
    ...(canonicalValue(post) as { [key: string]: Json }),
    nonce: toBase64Url(post.nonce),
    sig: toBase64Url(post.signature),
    id: post.id,
  };
}

export function envelopeJson(post: ForumerPost): string {
  return dump(envelopeValue(post));
}

export function encodeWire(post: ForumerPost): Uint8Array {
  const wire = dump({ v: 1, t: "post", env: envelopeJson(post) });
  const bytes = utf8(wire);
  if (bytes.length > MAX_WIRE_BYTES) throw new ForumerError("The signed comment is too large.");
  return bytes;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function leadingZeroBits(hash: Uint8Array): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    for (let i = 7; i >= 0 && ((byte >> i) & 1) === 0; i--) bits += 1;
    break;
  }
  return bits;
}

export function workBits(post: ForumerPost): number {
  const material = concat(utf8(canonicalJson(post)), post.nonce);
  return leadingZeroBits(blake2b(material, { dkLen: 32 }));
}

function incrementNonce(nonce: Uint8Array) {
  for (let i = 0; i < nonce.length; i++) {
    const next = (nonce[i] ?? 0) + 1;
    nonce[i] = next & 0xff;
    if (next !== 256) break;
  }
}

function isLowerHex(value: string, size: number): boolean {
  return value.length === size && /^[0-9a-f]+$/.test(value);
}

function sameDomains(domains: string[]): boolean {
  const normalized = normalizeDomains(domains);
  return normalized.length === domains.length && normalized.every((domain, index) => domain === domains[index]);
}

function presentation(
  disclosure: Disclosure,
  alias: string | undefined,
  showFingerprint: boolean | undefined,
): { alias: string; showFingerprint: boolean } {
  if (disclosure === "anonymous") return { alias: "", showFingerprint: false };
  if (disclosure === "alias") {
    const name = (alias ?? "").trim();
    if (!name || byteLength(name) > 32) throw new ForumerError("That name is empty or longer than Forumer allows.");
    return { alias: name, showFingerprint: showFingerprint !== false };
  }
  return { alias: "", showFingerprint: true };
}

function minimumPow(disclosure: Disclosure): number {
  return disclosure === "anonymous" ? ANONYMOUS_POW_BITS : PERSONA_POW_BITS;
}

export function verifyPost(post: ForumerPost, minPowBits = minimumPow(post.disclosure)): void {
  if (post.version !== 1) throw new ForumerError("That post uses a Forumer version this relay does not read.");
  if (post.publicKey.length !== 32 || post.signature.length !== 64 || post.nonce.length !== NONCE_BYTES) {
    throw new ForumerError("The signature on that post is the wrong size.");
  }
  if (!isLowerHex(post.id, ID_HEX_LENGTH)) throw new ForumerError("That post id is not 32 hex characters.");
  if (!post.forum || byteLength(post.forum) > 64) throw new ForumerError("That post names a forum Forumer would reject.");
  if (post.timestampMs <= 0) throw new ForumerError("That post has no timestamp.");
  if (byteLength(post.body) > MAX_BODY_BYTES || byteLength(post.title) > 200) {
    throw new ForumerError("That post is over Forumer's size limit.");
  }
  if (post.media.length > 4) throw new ForumerError("That post has too many attachments.");
  for (const media of post.media) {
    if (!media.cid || byteLength(media.cid) > 128 || byteLength(media.mime) > 64 || !isLowerHex(media.sha256, 64)) {
      throw new ForumerError("An attachment on that post is malformed.");
    }
    if (!Number.isInteger(media.size) || media.size < 0) throw new ForumerError("An attachment on that post is malformed.");
  }
  if (post.kind === "post") {
    if (!post.title || post.root || post.parent || post.domains.length === 0 || !sameDomains(post.domains)) {
      throw new ForumerError("That topic is malformed.");
    }
  } else if (post.kind === "reply") {
    if (post.title || post.domains.length > 0 || !post.body) throw new ForumerError("A comment needs a body and no title.");
    if (!isLowerHex(post.root, ID_HEX_LENGTH) || !isLowerHex(post.parent, ID_HEX_LENGTH)) {
      throw new ForumerError("A comment has to name the topic it answers.");
    }
  } else {
    throw new ForumerError("That message is not a Forumer post.");
  }
  if (post.disclosure === "anonymous") {
    if (post.alias || post.showFingerprint) throw new ForumerError("An anonymous post is shaped wrong.");
  } else if (post.disclosure === "alias") {
    if (!post.alias || byteLength(post.alias) > 32) throw new ForumerError("That alias is empty or too long.");
  } else if (post.disclosure === "persona") {
    if (post.alias || !post.showFingerprint) throw new ForumerError("A persona post is shaped wrong.");
  } else {
    throw new ForumerError("Unknown disclosure.");
  }
  if (post.powBits < minPowBits) throw new ForumerError("That post did not pay the proof-of-work Forumer requires.");

  const canonical = utf8(canonicalJson(post));
  if (canonical.length > MAX_ENVELOPE_BYTES) throw new ForumerError("That post is over Forumer's size limit.");
  if (workBits(post) < post.powBits) throw new ForumerError("The proof-of-work on that post does not check out.");

  const signed = concat(canonical, post.nonce);
  const valid = ed25519.verify(post.signature, signed, post.publicKey, { zip215: false });
  if (!valid) throw new ForumerError("The signature on that post does not match.");
  const id = toHex(blake2b(concat(signed, post.signature), { dkLen: 16 }));
  if (id !== post.id) throw new ForumerError("That post id does not match its contents.");
}

export function placementProblem(reply: ForumerPost, parent: ForumerPost | undefined): string | null {
  if (reply.kind !== "reply") return null;
  if (!parent) return null;
  if (parent.forum !== reply.forum) return "That comment points at a post in another forum.";
  if (reply.parent === reply.root) {
    return parent.kind === "post" ? null : "That comment's parent is not the topic.";
  }
  if (parent.kind !== "reply" || parent.root !== reply.root) return "That comment's parent is in another thread.";
  if (parent.parent !== parent.root) return "Forumer only nests comments two levels deep.";
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") throw new ForumerError("A Forumer field is missing.");
  return value;
}

function readInt(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isInteger(value)) throw new ForumerError("A Forumer field is missing.");
  return value;
}

function readPost(envelope: Record<string, unknown>): ForumerPost {
  const kind = readString(envelope, "kind");
  const disclosure = readString(envelope, "disc");
  if (kind !== "post" && kind !== "reply") throw new ForumerError("That message is not a Forumer post.");
  if (disclosure !== "persona" && disclosure !== "alias" && disclosure !== "anonymous") {
    throw new ForumerError("Unknown disclosure.");
  }
  const publicKey = fromBase64Url(readString(envelope, "pk"));
  const nonce = fromBase64Url(readString(envelope, "nonce"));
  const signature = fromBase64Url(readString(envelope, "sig"));
  const domainsRaw = envelope.domains;
  const mediaRaw = envelope.media;
  if (!Array.isArray(domainsRaw) || !domainsRaw.every((item) => typeof item === "string")) {
    throw new ForumerError("A Forumer field is missing.");
  }
  if (!Array.isArray(mediaRaw)) throw new ForumerError("A Forumer field is missing.");
  const media = mediaRaw.map((item) => {
    const row = asRecord(item);
    if (!row) throw new ForumerError("An attachment on that post is malformed.");
    return {
      cid: readString(row, "cid"),
      mime: readString(row, "mime"),
      size: readInt(row, "size"),
      sha256: readString(row, "sha256"),
    };
  });
  if (typeof envelope.fp !== "boolean") throw new ForumerError("A Forumer field is missing.");
  return {
    version: readInt(envelope, "v"),
    kind,
    forum: readString(envelope, "forum"),
    root: readString(envelope, "root"),
    parent: readString(envelope, "parent"),
    title: readString(envelope, "title"),
    body: readString(envelope, "body"),
    domains: domainsRaw,
    media,
    timestampMs: readInt(envelope, "ts"),
    publicKey,
    disclosure,
    alias: readString(envelope, "alias"),
    showFingerprint: envelope.fp,
    powBits: readInt(envelope, "pow"),
    nonce,
    signature,
    id: readString(envelope, "id"),
  };
}

// The phone's Node is built without ICU, where TextDecoder rejects `fatal: true`.
export function decodeUtf8Strict(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-8").decode(bytes);
  const again = new TextEncoder().encode(text);
  if (again.length !== bytes.length) throw new ForumerError("That message is not valid UTF-8.");
  for (let i = 0; i < bytes.length; i++) {
    if (again[i] !== bytes[i]) throw new ForumerError("That message is not valid UTF-8.");
  }
  return text;
}

export function parseWire(bytes: Uint8Array): ForumerPost {
  if (bytes.length > MAX_WIRE_BYTES) throw new ForumerError("That message is too large.");
  let wire: unknown;
  try {
    wire = JSON.parse(decodeUtf8Strict(bytes));
  } catch {
    throw new ForumerError("That message is not a Forumer post.");
  }
  const record = asRecord(wire);
  if (!record || record.v !== 1 || record.t !== "post" || typeof record.env !== "string") {
    throw new ForumerError("That message is not a Forumer post.");
  }
  if (byteLength(record.env) > MAX_ENVELOPE_BYTES) throw new ForumerError("That post is over Forumer's size limit.");
  let envelope: unknown;
  try {
    envelope = JSON.parse(record.env);
  } catch {
    throw new ForumerError("That message is not a Forumer post.");
  }
  const fields = asRecord(envelope);
  if (!fields) throw new ForumerError("That message is not a Forumer post.");
  return readPost(fields);
}

export function assertFresh(timestampMs: number, nowMs: number): void {
  if (timestampMs > nowMs + MAX_FUTURE_MS) {
    throw new ForumerError("That comment is dated too far in the future. Forumer would drop it. Check this phone's clock.");
  }
  if (timestampMs < nowMs - MAX_PAST_MS) {
    throw new ForumerError("That comment took too long to sign. Try sending it again.");
  }
}

type SealInput = {
  timestampMs: number;
  seed: Uint8Array;
  disclosure?: Disclosure;
  alias?: string;
  showFingerprint?: boolean;
  powBits?: number;
  nonceStart?: Uint8Array;
  yieldEvery?: number;
  onTried?: (tried: number) => void;
};

export type SignReplyInput = SealInput & {
  body: string;
  root: string;
  parent: string;
};

export type SignTopicInput = SealInput & {
  title: string;
  body?: string;
  domains?: string[];
};

async function sealPost(draft: ForumerPost, input: SealInput, powBits: number): Promise<SignedReply> {
  const canonical = utf8(canonicalJson(draft));
  const yieldEvery = input.yieldEvery ?? 0;
  let tried = 0;
  while (leadingZeroBits(blake2b(concat(canonical, draft.nonce), { dkLen: 32 })) < powBits) {
    incrementNonce(draft.nonce);
    tried += 1;
    if (tried > 8_000_000) throw new ForumerError("Proof-of-work took too long on this phone.");
    if (yieldEvery > 0 && tried % yieldEvery === 0) {
      input.onTried?.(tried);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const signedBytes = concat(canonical, draft.nonce);
  draft.signature = ed25519.sign(signedBytes, input.seed);
  draft.id = toHex(blake2b(concat(signedBytes, draft.signature), { dkLen: 16 }));
  const wire = encodeWire(draft);
  verifyPost(draft, powBits);
  const again = parseWire(wire);
  verifyPost(again, powBits);
  return { id: draft.id, author: authorDisplay(draft), wire, post: draft };
}

function signingMaterial(input: SealInput): { presented: { alias: string; showFingerprint: boolean }; powBits: number; publicKey: Uint8Array; nonce: Uint8Array; disclosure: Disclosure } {
  if (input.timestampMs <= 0) throw new ForumerError("That post has no timestamp.");
  const disclosure = input.disclosure ?? "persona";
  const presented = presentation(disclosure, input.alias, input.showFingerprint);
  const powBits = input.powBits ?? (disclosure === "anonymous" ? ANONYMOUS_POW_BITS : PERSONA_POW_BITS);
  if (!Number.isInteger(powBits) || powBits < 0 || powBits > 32) throw new ForumerError("Bad proof-of-work setting.");
  const publicKey = publicKeyFromSeed(input.seed);
  const nonce = new Uint8Array(NONCE_BYTES);
  if (input.nonceStart) {
    if (input.nonceStart.length !== NONCE_BYTES) throw new ForumerError("The nonce is the wrong size.");
    nonce.set(input.nonceStart);
  } else {
    crypto.getRandomValues(nonce);
  }
  return { presented, powBits, publicKey, nonce, disclosure };
}

export async function signPersonaReply(input: SignReplyInput): Promise<SignedReply> {
  const body = input.body.trim();
  if (!body) throw new ForumerError("Write a comment.");
  if (byteLength(body) > MAX_BODY_BYTES) throw new ForumerError("That comment is over Forumer's size limit.");
  if (!isLowerHex(input.root, ID_HEX_LENGTH) || !isLowerHex(input.parent, ID_HEX_LENGTH)) {
    throw new ForumerError("A comment has to name the topic it answers.");
  }
  const { presented, powBits, publicKey, nonce, disclosure } = signingMaterial(input);
  return sealPost(
    {
      version: 1,
      kind: "reply",
      forum: FORUM,
      root: input.root,
      parent: input.parent,
      title: "",
      body,
      domains: [],
      media: [],
      timestampMs: input.timestampMs,
      publicKey,
      disclosure,
      alias: presented.alias,
      showFingerprint: presented.showFingerprint,
      powBits,
      nonce,
      signature: new Uint8Array(64),
      id: "",
    },
    input,
    powBits,
  );
}

export async function signPersonaTopic(input: SignTopicInput): Promise<SignedReply> {
  const title = input.title.trim();
  if (!title) throw new ForumerError("A topic needs a title.");
  if (byteLength(title) > 200) throw new ForumerError("That title is over Forumer's size limit.");
  const body = (input.body ?? "").trim();
  if (byteLength(body) > MAX_BODY_BYTES) throw new ForumerError("That topic is over Forumer's size limit.");
  const domains = normalizeDomains(input.domains ?? []);
  const { presented, powBits, publicKey, nonce, disclosure } = signingMaterial(input);
  return sealPost(
    {
      version: 1,
      kind: "post",
      forum: FORUM,
      root: "",
      parent: "",
      title,
      body,
      domains: domains.length > 0 ? domains : ["general"],
      media: [],
      timestampMs: input.timestampMs,
      publicKey,
      disclosure,
      alias: presented.alias,
      showFingerprint: presented.showFingerprint,
      powBits,
      nonce,
      signature: new Uint8Array(64),
      id: "",
    },
    input,
    powBits,
  );
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) throw new ForumerError("That is not hex.");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function fromBase64Url(text: string): Uint8Array {
  if (!text || /[^A-Za-z0-9_-]/.test(text)) throw new ForumerError("A Forumer field is not base64url.");
  const padded = text + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded.replaceAll("-", "+").replaceAll("_", "/"));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array {
  if (!text || text.length > 48_000) throw new ForumerError("The signed comment is missing or too large.");
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    throw new ForumerError("The signed comment is not readable.");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
