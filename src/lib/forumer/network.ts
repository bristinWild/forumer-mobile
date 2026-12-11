import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { noise, pureJsCrypto } from "@chainsafe/libp2p-noise";
import { tcp } from "@libp2p/tcp";
import {
  Protocols,
  createDecoder,
  createEncoder,
  createLightNode,
  waitForRemotePeer,
  type LightNode,
} from "@waku/sdk";
import {
  CLUSTER_ID,
  CONTENT_TOPIC,
  FORUM,
  ForumerError,
  PUBSUB_TOPIC,
  SHARD_ID,
  type FeedResponse,
  type ForumerPost,
  type StoreArchive,
  acceptTimestamp,
  authorDisplay,
  base64ToBytes,
  bytesToBase64,
  decodePayload,
  encodeDigest,
  encodeRange,
  encodeWire,
  fingerprint,
  historyWindowStart,
  listsUnknown,
  makeDigest,
  missingFrom,
  parseWire,
  placementProblem,
  protocolConstants,
  toFeedReply,
  toFeedTopic,
  verifyPost,
  withinLimit,
} from "@/lib/forumer/codec";

// The logos.dev store nodes of Logos Testnet v0.4, as Forumer 0.3.0 lists them
// (src/forumer_backend.cpp). The fleet was redeployed for v0.4, so the peer ids
// before it no longer answer.
const STORE_PEERS = [
  "/dns4/delivery-01.do-ams3.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAmQabBHENv6kgCHAT8Cic517WQqE6RRtrmKVRCDVfazVNj",
  "/dns4/delivery-02.do-ams3.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAmHCgyhHbfhoSdWcsU1ka7Dpx9ZEXfi2qDqSGL2RwnNv4t",
  "/dns4/delivery-01.gc-us-central1-a.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAkwEoBh8ALMQDQbK2augCbpc4Ex8mt4e2JWpP9xnSPetoi",
  "/dns4/delivery-02.gc-us-central1-a.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAm9FDUrL2iGDsEFYntjLAFrZEoENgEYjHvPvM14acFCZ3Z",
  "/dns4/delivery-01.ac-cn-hongkong-c.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAmGrh92YTu2UpCHeY8tWAfUhwCkzt48zcX2jjrimQrbEbq",
  "/dns4/delivery-02.ac-cn-hongkong-c.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAm4e3iRT5XumvXDGy2Xa2XybTJsLtqkTiEQacjs2zq661K",
];

function storePeers(): string[] {
  try {
    const file = join(dirname(process.argv[1] ?? "."), "peers.json");
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((item) => typeof item === "string")) return parsed;
  } catch {
    // The desktop app keeps the hostnames above.
  }
  return STORE_PEERS;
}

const protocol = protocolConstants();
const STORE_LOOKBACK_MS = 24 * 60 * 60 * 1000 - 60_000;
const LIVE_WINDOW_MS = protocol.liveWindowMs;
const MAX_FUTURE_MS = protocol.maxFutureMs;
const MAX_PAST_MS = 15 * 60 * 1000;
const DIAL_TIMEOUT_MS = 12_000

const routingInfo = {
  clusterId: CLUSTER_ID,
  shardId: SHARD_ID,
  pubsubTopic: PUBSUB_TOPIC,
};

let booting: Promise<LightNode> | null = null;
let forumLoop: Promise<void> | null = null;
let storeLoaded: Promise<void> | null = null;
let resolveStoreLoaded: (() => void) | null = null;
const held = new Map<string, ForumerPost>();
const wires = new Map<string, Uint8Array>();
const SNAPSHOT_LIMIT = 1_500;
let heldChanges = 0;
const seenOnWire = new Map<string, number>();
let lastDigestMs = 0;
let lastRangeAnswerMs = 0;
let lastRangeSendMs = 0;
let historyFloor = 0;
let historyTarget = 0;
let syncingUntil = 0;
let archiveAttempts = 0;
let querying = false;
let archive: StoreArchive = { state: "asking", messages: 0, posts: 0, peer: "" };
const personaHits = new Map<string, { kind: ForumerPost["kind"]; at: number }[]>();
// Keys with at least one post held, hex. Used for the new-key budget and for
// mining a key's first post harder (Forumer 0.2.4, flood.h layer 3).
const knownAuthors = new Set<string>();
// When each key's posts reached us (live only), for the arrival limit (flood.h 2a).
const arrivals = new Map<string, { kind: ForumerPost["kind"]; at: number }[]>();
// While importing from a store node or our own history walk, posts are held to
// a per-day limit instead of the live ones (flood.h 2b).
let storeImport = false;
let historyFrom = 0;
let historyTo = 0;
// Delivery 0.4 nodes can drop and re-take a connection while messages still
// flow. A peer that answered in the last five minutes counts as connected, as
// in Forumer 0.3.0.
const FLOWING_WINDOW_MS = 5 * 60 * 1000;
let lastContactMs = 0;

class Bucket {
  private tokens: number;
  private at = Date.now();
  constructor(private readonly perMinute: number, private readonly burst: number) {
    this.tokens = burst;
  }
  take(now = Date.now()): boolean {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 60_000) * this.perMinute);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
const newKeyBudget = new Bucket(protocolConstants().newKeyPerMinute, protocolConstants().newKeyBurst);
const priorityKeyBudget = new Bucket(protocolConstants().priorityPerMinute, protocolConstants().priorityBurst);

function keyHex(key: Uint8Array): string {
  let out = "";
  for (const b of key) out += b.toString(16).padStart(2, "0");
  return out;
}

/** Whether any post held on this phone is signed by this key. */
export function hasAuthor(publicKey: Uint8Array): boolean {
  return knownAuthors.has(keyHex(publicKey));
}

function arrivedRecently(post: ForumerPost, now: number): number {
  const key = keyHex(post.publicKey);
  const recent = (arrivals.get(key) ?? []).filter((hit) => now - hit.at < protocol.floodWindowMs);
  arrivals.set(key, recent);
  return recent.filter((hit) => hit.kind === post.kind).length;
}

function noteArrival(post: ForumerPost, now: number) {
  const key = keyHex(post.publicKey);
  const recent = arrivals.get(key) ?? [];
  recent.push({ kind: post.kind, at: now });
  arrivals.set(key, recent);
}

function noteContact() {
  lastContactMs = Date.now();
}

function personaAllowed(author: string, kind: ForumerPost["kind"]): boolean {
  const now = Date.now();
  const recent = (personaHits.get(author) ?? []).filter((hit) => now - hit.at < protocol.floodWindowMs);
  personaHits.set(author, recent);
  return withinLimit(kind, recent.filter((hit) => hit.kind === kind).length);
}

function notePersona(author: string, kind: ForumerPost["kind"]) {
  const recent = personaHits.get(author) ?? [];
  recent.push({ kind, at: Date.now() });
  personaHits.set(author, recent);
}

function routing() {
  return routingInfo;
}

async function boot(): Promise<LightNode> {
  const node = await createLightNode({
    defaultBootstrap: false,
    bootstrapPeers: storePeers(),
    store: { peers: storePeers() },
    networkConfig: { clusterId: CLUSTER_ID, numShardsInCluster: 8 },
    discovery: { dns: false, peerExchange: false, peerCache: false },
    // js-waku's default node only speaks WebSocket. logos.dev store nodes are TCP.
    // pureJsCrypto avoids OpenSSL X25519, which nodejs-mobile reports as "no crypto".
    libp2p: { transports: [tcp()], connectionEncrypters: [noise({ crypto: pureJsCrypto })] },
  });
  if (!node.isStarted()) await node.start();
  // A dead peer can leave dial() pending for minutes. Do not make the phone wait for every one.
  for (const addr of storePeers()) {
    void node.dial(addr).catch((error: unknown) => {
      console.warn("forumer peer did not connect", addr, error);
    });
  }
  await waitForRemotePeer(node, [Protocols.Store], DIAL_TIMEOUT_MS);
  return node;
}

function node(): Promise<LightNode> {
  if (!booting) {
    booting = boot().catch((error: unknown) => {
      booting = null;
      throw error;
    });
  }
  return booting;
}

export type RelayStatus = {
  state: "ready" | "limited" | "down";
  detail: string;
  peers: number;
  store: boolean;
  lightPush: boolean;
};

export async function getRelayStatus(): Promise<RelayStatus> {
  try {
    const waku = await node();
    const peers = await waku.getConnectedPeers();
    const [store, lightPush] = await Promise.all([
      peerReady(waku, Protocols.Store),
      peerReady(waku, Protocols.LightPush),
    ]);
    const flowing = lastContactMs > 0 && Date.now() - lastContactMs < FLOWING_WINDOW_MS;
    const state = (store && lightPush) || flowing ? "ready" : store || lightPush ? "limited" : "down";
    const detail = store && lightPush ? statusDetail(store, lightPush) : flowing ? "A logos.dev peer answered in the last five minutes." : statusDetail(store, lightPush);
    return { state, peers: peers.length, store, lightPush, detail };
  } catch (error) {
    const raw = error instanceof Error ? error.message : "";
    const detail = /failed to fetch|fetch failed|getaddrinfo|ENOTFOUND|EAI_AGAIN/i.test(raw)
      ? "Could not look up logos.dev."
      : raw || "Could not reach logos.dev.";
    return { state: "down", detail, peers: 0, store: false, lightPush: false };
  }
}

function peerReady(waku: LightNode, protocol: Protocols): Promise<boolean> {
  return waitForRemotePeer(waku, [protocol], 4_000).then(
    () => true,
    () => false,
  );
}

function statusDetail(store: boolean, lightPush: boolean): string {
  if (store && lightPush) return "This computer can read the public forum and send comments.";
  if (store) return "This computer can read the forum. Sending is not ready yet.";
  if (lightPush) return "This computer can send. Reading the forum is not ready yet.";
  return "No logos.dev peer is connected from this computer.";
}

function remember(post: ForumerPost, wire?: Uint8Array) {
  if (!held.has(post.id)) heldChanges += 1;
  held.set(post.id, post);
  knownAuthors.add(keyHex(post.publicKey));
  if (wire) wires.set(post.id, wire);
  seenOnWire.set(post.id, Date.now());
}

function sameKey(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function authorCount(post: ForumerPost): number {
  const from = post.timestampMs - protocol.floodWindowMs;
  let count = 0;
  for (const other of held.values()) {
    if (other.kind !== post.kind || other.id === post.id || !sameKey(other.publicKey, post.publicKey)) continue;
    if (other.timestampMs >= from && other.timestampMs < post.timestampMs) count += 1;
  }
  return count;
}

function authorCountSince(post: ForumerPost, spanMs: number): number {
  const from = post.timestampMs - spanMs;
  let count = 0;
  for (const other of held.values()) {
    if (other.kind !== post.kind || other.id === post.id || !sameKey(other.publicKey, post.publicKey)) continue;
    if (other.timestampMs >= from && other.timestampMs < post.timestampMs) count += 1;
  }
  return count;
}

function fromHistory(post: ForumerPost): boolean {
  return storeImport || (historyTo > 0 && post.timestampMs >= historyFrom && post.timestampMs < historyTo);
}

// The checks Forumer 0.3.0 makes before storing a post (ForumerBackend::checkPost).
function incomingOk(post: ForumerPost, bulk: boolean, now: number): boolean {
  if (post.forum !== FORUM) return false;
  try {
    verifyPost(post);
  } catch {
    return false;
  }
  if (!acceptTimestamp(post.timestampMs, now)) return false;
  if (post.kind === "reply" && placementProblem(post, held.get(post.parent))) return false;
  if (!withinLimit(post.kind, authorCount(post))) return false;
  if (!bulk) {
    const max = post.kind === "post" ? protocol.maxTopicsPerArrival : protocol.maxRepliesPerArrival;
    if (arrivedRecently(post, now) >= max) return false;
  } else {
    const max = post.kind === "post" ? protocol.maxTopicsPerDay : protocol.maxRepliesPerDay;
    if (authorCountSince(post, protocol.dayMs) >= max) return false;
  }
  return true;
}

function postsIn(sinceMs: number, untilMs = 0): ForumerPost[] {
  return [...held.values()]
    .filter((post) => post.timestampMs >= sinceMs && (untilMs === 0 || post.timestampMs < untilMs))
    .sort((a, b) => b.timestampMs - a.timestampMs);
}

function oldestTimestamp(): number {
  let oldest = 0;
  for (const post of held.values()) {
    if (oldest === 0 || post.timestampMs < oldest) oldest = post.timestampMs;
  }
  return oldest;
}

type DigestMessage = { since: number; until: number; have: string[]; oldest: number };

function summarize(posts: ForumerPost[]) {
  return posts.map((post) => ({ id: post.id, timestampMs: post.timestampMs }));
}

async function publishBytes(waku: LightNode, bytes: Uint8Array): Promise<boolean> {
  if (!waku.lightPush) return false;
  try {
    await waitForRemotePeer(waku, [Protocols.LightPush], 4_000);
  } catch {
    return false;
  }
  const encoder = createEncoder({ contentTopic: CONTENT_TOPIC, routingInfo: routing(), ephemeral: false });
  const result = await waku.lightPush.send(encoder, { payload: bytes });
  return result.successes.length > 0;
}

async function resend(waku: LightNode, post: ForumerPost) {
  const wire = wires.get(post.id);
  if (!wire) return;
  const seen = seenOnWire.get(post.id) ?? 0;
  if (Date.now() - seen < 30_000) return;
  seenOnWire.set(post.id, Date.now());
  await publishBytes(waku, wire).catch(() => undefined);
}

function answerDigest(waku: LightNode, digest: DigestMessage, ranged: boolean) {
  const now = Date.now();
  const since = ranged ? digest.since : Math.max(digest.since, now - LIVE_WINDOW_MS);
  const until = ranged ? digest.until : 0;
  const asked = { ...digest, since, until };
  const missing = missingFrom(asked, summarize(postsIn(since, until)));
  for (const id of missing) {
    const post = held.get(id);
    if (post) void resend(waku, post);
  }
  if (!ranged && digest.oldest > 0 && digest.oldest < now && (historyTarget === 0 || digest.oldest < historyTarget)) {
    historyTarget = digest.oldest;
  }
  const known = summarize(postsIn(Math.max(digest.since, now - 2 * LIVE_WINDOW_MS)));
  if (!ranged && listsUnknown(digest, known) && now - lastDigestMs > 8_000) void sendDigest(waku);
}

function acceptWire(payload: Uint8Array, live: boolean) {
  const decoded = decodePayload(payload);
  if (!decoded) return;
  noteContact();
  if (decoded.type === "post") {
    const post = decoded.post;
    if (held.has(post.id)) {
      // Only a copy that verifies counts as seen, so a forged message carrying
      // a real post's id can't suppress its repair (review F8).
      try {
        verifyPost(post);
        seenOnWire.set(post.id, Date.now());
      } catch {
        // ignore
      }
      return;
    }
    const now = Date.now();
    const bulk = !live || fromHistory(post);
    if (!incomingOk(post, bulk, now)) return;
    // Keys we've never seen share a budget; posts with more work behind them
    // first draw from a lane of their own (review F7). Over budget, the post
    // isn't stored yet: the next digest offers it again.
    if (!bulk && !hasAuthor(post.publicKey)) {
      const costly = post.powBits >= protocol.powPriority;
      if (!(costly && priorityKeyBudget.take(now)) && !newKeyBudget.take(now)) return;
    }
    if (!bulk) noteArrival(post, now);
    remember(post, payload);
    return;
  }
  if (!live) return;
  const ranged = decoded.type === "range";
  if (ranged && Date.now() - lastRangeAnswerMs <= 3_000) return;
  if (ranged) lastRangeAnswerMs = Date.now();
  void node().then((waku) => answerDigest(waku, decoded.digest, ranged)).catch(() => undefined);
}

async function sendDigest(waku: LightNode) {
  const now = Date.now();
  if (now - lastDigestMs < 5_000) return;
  const since = now - LIVE_WINDOW_MS;
  const digest = makeDigest(summarize(postsIn(since)), since);
  const oldest = oldestTimestamp();
  if (oldest > 0) digest.oldest = oldest;
  lastDigestMs = now;
  await publishBytes(waku, encodeDigest(digest));
}

async function sendRange(waku: LightNode) {
  const now = Date.now();
  if (historyTarget === 0 || historyTarget >= historyFloor || now - lastRangeSendMs < 12_000) return;
  const until = historyFloor;
  const since = historyWindowStart(until, historyTarget, summarize([...held.values()]));
  const digest = makeDigest(summarize(postsIn(since, until)), since, until);
  lastRangeSendMs = now;
  historyFloor = since;
  historyFrom = since;
  historyTo = Math.max(historyTo, until);
  await publishBytes(waku, encodeRange(digest));
}

function topicCount(): number {
  let count = 0;
  for (const post of held.values()) if (post.kind === "post") count += 1;
  return count;
}

async function queryPeer(
  waku: LightNode,
  peerId: Awaited<ReturnType<LightNode["getConnectedPeers"]>>[number]["id"],
  timeStart: Date | undefined,
) {
  if (!waku.store) throw new ForumerError("The Forumer relay has no store client.", 503);
  const decoder = createDecoder(CONTENT_TOPIC, routing());
  const deadline = Date.now() + 8_000;
  const before = held.size;
  let messages = 0;
  let pages = 0;
  const pagesPromise = (async () => {
    try {
      for await (const batch of waku.store!.queryGenerator([decoder], {
        timeStart,
        paginationForward: false,
        paginationLimit: 100,
        peerId,
      })) {
        const page = await Promise.all(batch);
        for (const message of page) {
          if (!message?.payload) continue;
          messages += 1;
          acceptWire(message.payload, false);
        }
        pages += 1;
        if (pages >= 4 || Date.now() > deadline || held.size > before) break;
      }
    } catch (error) {
      if (Date.now() >= deadline) return;
      throw error;
    }
  })();
  await Promise.race([pagesPromise, new Promise((resolve) => setTimeout(resolve, 8_000))]);
  return { messages, posts: held.size - before };
}

async function queryStore(waku: LightNode) {
  if (querying) return;
  querying = true;
  archive = { ...archive, state: "asking", error: undefined };
  let lastError = "";
  let messages = 0;
  try {
    if (!waku.store) throw new ForumerError("The Forumer relay has no store client.", 503);
    const peers = await waku.getConnectedPeers();
    if (peers.length === 0) {
      archive = { state: "unreachable", messages: 0, posts: held.size, peer: "", error: "No logos.dev peer is connected." };
      return;
    }
    storeImport = true;
    for (const peer of peers.slice(0, 4)) {
      const label = peer.id.toString().slice(-8);
      archive = { ...archive, state: "asking", peer: label };
      try {
        const timed = await queryPeer(waku, peer.id, new Date(Date.now() - STORE_LOOKBACK_MS));
        messages += timed.messages;
        archive = { ...archive, messages, posts: held.size };
        if (timed.posts > 0) break;
        if (timed.messages === 0) {
          const open = await queryPeer(waku, peer.id, undefined);
          messages += open.messages;
          archive = { ...archive, messages, posts: held.size };
          if (open.posts > 0) break;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : "The store query failed.";
      }
    }
    archive = {
      state: topicCount() > 0 ? "done" : messages > 0 ? "empty" : "unreachable",
      messages,
      posts: held.size,
      peer: archive.peer,
      error: topicCount() > 0 ? undefined : lastError || undefined,
    };
  } catch (error) {
    archive = {
      state: "unreachable",
      messages,
      posts: held.size,
      peer: archive.peer,
      error: error instanceof Error ? error.message : "The store query failed.",
    };
  } finally {
    storeImport = false;
    querying = false;
    archiveAttempts += 1;
  }
}

async function listen(waku: LightNode) {
  if (!waku.filter) return;
  const decoder = createDecoder(CONTENT_TOPIC, routing());
  try {
    await waitForRemotePeer(waku, [Protocols.Filter], 4_000);
  } catch {
    return;
  }
  await waku.filter.subscribe(decoder, (message) => {
    if (message.payload) acceptWire(message.payload, true);
  });
}

function forumWork(waku: LightNode): Promise<void> {
  if (!storeLoaded) {
    storeLoaded = new Promise((resolve) => {
      resolveStoreLoaded = resolve;
    });
  }
  if (forumLoop) return forumLoop;
  syncingUntil = Date.now() + 90_000;
  historyFloor = Date.now() - LIVE_WINDOW_MS;
  forumLoop = (async () => {
    try {
      await queryStore(waku);
    } catch (error) {
      console.warn("forumer store query", error);
    } finally {
      resolveStoreLoaded?.();
    }
    await listen(waku).catch(() => undefined);
    await sendDigest(waku).catch(() => undefined);
    const followUp = setTimeout(() => {
      void sendDigest(waku).catch(() => undefined);
    }, 8_000);
    const history = setInterval(() => {
      void sendRange(waku).catch(() => undefined);
      if (Date.now() - lastDigestMs > 60_000) void sendDigest(waku).catch(() => undefined);
      if (topicCount() === 0) void queryStore(waku).catch(() => undefined);
    }, 15_000);
    followUp.unref?.();
    history.unref?.();
  })();
  return forumLoop;
}

export function startForumSync(): Promise<void> {
  return node()
    .then((waku) => forumWork(waku))
    .catch((error: unknown) => {
      console.warn("forumer sync", error);
    });
}

function toFeed(posts: ForumerPost[], nowMs: number, error?: string): FeedResponse {
  const topicIds = new Set<string>();
  const topics = posts
    .filter((post) => post.kind === "post")
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, 120)
    .map((post) => {
      topicIds.add(post.id);
      return toFeedTopic(post);
    });
  const replies = posts
    .filter((post) => post.kind === "reply" && (topicIds.size === 0 || topicIds.has(post.root)))
    .sort((a, b) => a.timestampMs - b.timestampMs)
    .slice(-800)
    .map(toFeedReply);
  const status = error && topics.length === 0 && replies.length === 0 ? "unreachable" : topics.length === 0 && replies.length === 0 ? "empty" : "ok";
  const stillAsking = topics.length === 0 && (archive.state === "asking" || archiveAttempts < 2);
  return {
    status,
    error: status === "unreachable" ? error : undefined,
    syncing: stillAsking || Date.now() < syncingUntil,
    archive,
    fetchedAt: nowMs,
    topics,
    replies,
  };
}

export function heldVersion(): number {
  return heldChanges;
}

export function snapshotPosts(): string[] {
  return [...held.values()]
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, SNAPSHOT_LIMIT)
    .map((post) => bytesToBase64(wires.get(post.id) ?? encodeWire(post)));
}

// Snapshots come from this device's private storage and were verified before they were saved.
export function restorePosts(saved: string[], nowMs = Date.now()): number {
  let restored = 0;
  for (const wire of saved) {
    try {
      const bytes = base64ToBytes(wire);
      const post = parseWire(bytes);
      if (post.forum !== FORUM || !acceptTimestamp(post.timestampMs, nowMs) || held.has(post.id)) continue;
      held.set(post.id, post);
      wires.set(post.id, bytes);
      knownAuthors.add(keyHex(post.publicKey));
      restored += 1;
    } catch {
      continue;
    }
  }
  if (restored > 0) syncingUntil = Math.max(syncingUntil, nowMs + 90_000);
  return restored;
}

export async function getFeed(force = false): Promise<FeedResponse> {
  const nowMs = Date.now();
  if (topicCount() > 0) {
    void node()
      .then((waku) => {
        void forumWork(waku);
        if (force && Date.now() - lastDigestMs > 5_000) void sendDigest(waku);
      })
      .catch(() => undefined);
    return toFeed([...held.values()], nowMs);
  }
  try {
    const waku = await node();
    const work = forumWork(waku);
    if (force && nowMs - lastDigestMs > 5_000) void sendDigest(waku);
    await Promise.race([storeLoaded ?? work, new Promise((resolve) => setTimeout(resolve, 22_000))]);
    return toFeed([...held.values()], Date.now());
  } catch (error) {
    const message =
      error instanceof ForumerError
        ? error.message
        : error instanceof Error && error.message
          ? `Could not reach a logos.dev store node. ${error.message}`
          : "Could not reach a logos.dev store node.";
    return toFeed([...held.values()], nowMs, message);
  }
}

// Signed posts logos.dev hasn't taken yet. Delivery 0.4 can refuse a send up
// front (not connected, rate limited); like Forumer 0.3.0 the post stays
// pending and is retried with backoff while the app runs. Pending posts are in
// the saved snapshot too, so after a restart peers' digests ask for them.
type Pending = { post: ForumerPost; bytes: Uint8Array; tries: number; nextMs: number; firstMs: number };
const outbox = new Map<string, Pending>();
const RETRY_FIRST_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const OUTBOX_GIVE_UP_MS = 24 * 60 * 60_000;
let outboxTimer: ReturnType<typeof setInterval> | null = null;

async function trySend(entry: Pending): Promise<boolean> {
  try {
    const waku = await node();
    if (await publishBytes(waku, entry.bytes)) {
      outbox.delete(entry.post.id);
      seenOnWire.set(entry.post.id, Date.now());
      noteContact();
      return true;
    }
  } catch {
    // fall through to backoff
  }
  entry.tries += 1;
  entry.nextMs = Date.now() + Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (entry.tries - 1));
  return false;
}

function runOutbox() {
  const now = Date.now();
  for (const entry of outbox.values()) {
    if (now - entry.firstMs > OUTBOX_GIVE_UP_MS) {
      outbox.delete(entry.post.id);
      continue;
    }
    if (entry.nextMs <= now) void trySend(entry);
  }
}

export function pendingIds(): string[] {
  return [...outbox.keys()];
}

async function deliver(post: ForumerPost, bytes: Uint8Array): Promise<{ id: string; author: string; pending: boolean }> {
  const author = fingerprintOf(post);
  if (!personaAllowed(author, post.kind)) {
    throw new ForumerError("That persona has sent enough through this phone for an hour.", 429);
  }
  remember(post, bytes);
  notePersona(author, post.kind);
  const now = Date.now();
  const entry: Pending = { post, bytes, tries: 0, nextMs: now, firstMs: now };
  outbox.set(post.id, entry);
  if (!outboxTimer) {
    outboxTimer = setInterval(runOutbox, 5_000);
    outboxTimer.unref?.();
  }
  const sent = await trySend(entry);
  return { id: post.id, author: authorDisplay(post), pending: !sent };
}

export async function publishReply(wireBase64: string, nowMs = Date.now()): Promise<{ id: string; author: string; pending: boolean }> {
  const bytes = base64ToBytes(wireBase64);
  const post = parseWire(bytes);
  if (post.kind !== "reply") throw new ForumerError("This page sends comments, not new topics.");
  checked(post, nowMs);
  const parent = held.get(post.parent);
  const placement = placementProblem(post, parent);
  if (placement) throw new ForumerError(placement);
  return deliver(post, bytes);
}

export async function publishTopic(wireBase64: string, nowMs = Date.now()): Promise<{ id: string; author: string; pending: boolean }> {
  const bytes = base64ToBytes(wireBase64);
  const post = parseWire(bytes);
  if (post.kind !== "post") throw new ForumerError("A topic needs a title.");
  checked(post, nowMs);
  return deliver(post, bytes);
}

function assertFresh(timestampMs: number, nowMs: number): void {
  if (timestampMs > nowMs + MAX_FUTURE_MS) {
    throw new ForumerError("That comment is dated too far in the future. Forumer would drop it. Check this phone's clock.");
  }
  if (timestampMs < nowMs - MAX_PAST_MS) {
    throw new ForumerError("That comment took too long to sign. Try sending it again.");
  }
}

function checked(post: ForumerPost, nowMs: number) {
  if (post.forum !== FORUM) throw new ForumerError("This phone posts to the public forum.");
  if (post.disclosure !== "persona" && post.disclosure !== "alias" && post.disclosure !== "anonymous") {
    throw new ForumerError("That message does not say how it is signed.");
  }
  verifyPost(post);
  assertFresh(post.timestampMs, nowMs);
}

function fingerprintOf(post: ForumerPost): string {
  return fingerprint(post.publicKey);
}
