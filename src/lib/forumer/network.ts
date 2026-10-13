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
  assertFresh,
  base64ToBytes,
  authorDisplay,
  bytesToBase64,
  encodeWire,
  fingerprint,
  parseWire,
  placementProblem,
  toFeedReply,
  toFeedTopic,
  verifyPost,
} from "@/lib/forumer/codec";

const STORE_PEERS = [
  "/dns4/delivery-01.do-ams3.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAmTUbnxLGT9JvV6mu9oPyDjqHK4Phs1VDJNUgESgNSkuby",
  "/dns4/delivery-02.do-ams3.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAmMK7PYygBtKUQ8EHp7EfaD3bCEsJrkFooK8RQ2PVpJprH",
  "/dns4/delivery-01.gc-us-central1-a.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAm4S1JYkuzDKLKQvwgAhZKs9otxXqt8SCGtB4hoJP1S397",
  "/dns4/delivery-02.gc-us-central1-a.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAm8Y9kgBNtjxvCnf1X6gnZJW5EGE4UwwCL3CCm55TwqBiH",
  "/dns4/delivery-01.ac-cn-hongkong-c.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAm8YokiNun9BkeA1ZRmhLbtNUvcwRr64F69tYj9fkGyuEP",
  "/dns4/delivery-02.ac-cn-hongkong-c.logos.dev.status.im/tcp/30303/p2p/16Uiu2HAkvwhGHKNry6LACrB8TmEFoCJKEX29XR5dDUzk3UT3UNSE",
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

const STORE_LOOKBACK_MS = 24 * 60 * 60 * 1000 - 60_000;
const LIVE_WINDOW_MS = 48 * 60 * 60 * 1000;
const HISTORY_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
const SHORT_ID_LENGTH = 16;
const MAX_DIGEST_IDS = 512;
const MAX_ANSWER = 24;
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
const personaHits = new Map<string, number[]>();

function personaAllowed(author: string): boolean {
  const now = Date.now();
  const recent = (personaHits.get(author) ?? []).filter((at) => now - at < 60 * 60 * 1000);
  personaHits.set(author, recent);
  return recent.length < 30;
}

function notePersona(author: string) {
  const recent = personaHits.get(author) ?? [];
  recent.push(Date.now());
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
    const state = store && lightPush ? "ready" : store || lightPush ? "limited" : "down";
    return { state, peers: peers.length, store, lightPush, detail: statusDetail(store, lightPush) };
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

function shortId(id: string): string {
  return id.slice(0, SHORT_ID_LENGTH);
}

function remember(post: ForumerPost) {
  if (!held.has(post.id)) heldChanges += 1;
  held.set(post.id, post);
  seenOnWire.set(post.id, Date.now());
}

function readPayload(payload: Uint8Array, nowMs: number): ForumerPost | null {
  try {
    const post = parseWire(payload);
    if (post.forum !== FORUM) return null;
    verifyPost(post);
    if (post.timestampMs > nowMs + 10 * 60 * 1000) return null;
    return post;
  } catch {
    return null;
  }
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

function readDigest(value: unknown, ranged: boolean): DigestMessage | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || typeof record.since !== "number" || !Array.isArray(record.have)) return null;
  if (record.have.length > MAX_DIGEST_IDS || record.have.some((id) => typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id))) return null;
  const until = ranged ? record.until : 0;
  if (ranged && (typeof until !== "number" || until <= record.since)) return null;
  const oldest = !ranged && typeof record.oldest === "number" && record.oldest > 0 ? record.oldest : 0;
  return { since: record.since, until: typeof until === "number" ? until : 0, have: record.have, oldest };
}

function utf8Json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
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
  const seen = seenOnWire.get(post.id) ?? 0;
  if (Date.now() - seen < 30_000) return;
  seenOnWire.set(post.id, Date.now());
  await publishBytes(waku, encodeWire(post)).catch(() => undefined);
}

function answerDigest(waku: LightNode, digest: DigestMessage, ranged: boolean) {
  const now = Date.now();
  const since = ranged ? digest.since : Math.max(digest.since, now - LIVE_WINDOW_MS);
  const until = ranged ? digest.until : 0;
  const have = new Set(digest.have);
  const missing = postsIn(since, until)
    .filter((post) => !have.has(shortId(post.id)))
    .slice(0, MAX_ANSWER);
  for (const post of missing) void resend(waku, post);
  if (!ranged && digest.oldest > 0 && digest.oldest < now && (historyTarget === 0 || digest.oldest < historyTarget)) {
    historyTarget = digest.oldest;
  }
  const known = new Set(postsIn(Math.max(digest.since, now - 2 * LIVE_WINDOW_MS)).map((post) => shortId(post.id)));
  const unknown = digest.have.some((id) => !known.has(id));
  if (!ranged && unknown && now - lastDigestMs > 8_000) void sendDigest(waku, "prompted");
}

function acceptWire(payload: Uint8Array, live: boolean) {
  const nowMs = Date.now();
  const post = readPayload(payload, nowMs);
  if (post) {
    remember(post);
    return;
  }
  if (!live) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object") return;
  const record = parsed as Record<string, unknown>;
  if (record.t === "digest") {
    const digest = readDigest(record, false);
    if (digest) {
      void node().then((waku) => answerDigest(waku, digest, false)).catch(() => undefined);
    }
  } else if (record.t === "range") {
    const digest = readDigest(record, true);
    if (digest && Date.now() - lastRangeAnswerMs > 3_000) {
      lastRangeAnswerMs = Date.now();
      void node().then((waku) => answerDigest(waku, digest, true)).catch(() => undefined);
    }
  }
}

async function sendDigest(waku: LightNode, _why: string) {
  const now = Date.now();
  if (now - lastDigestMs < 5_000) return;
  const since = now - LIVE_WINDOW_MS;
  const listed = postsIn(since).slice(0, MAX_DIGEST_IDS);
  const oldest = oldestTimestamp();
  const digest: { have: string[]; oldest?: number; since: number; t: "digest"; v: 1 } = {
    have: listed.map((post) => shortId(post.id)),
    since: listed.length === MAX_DIGEST_IDS ? Math.max(since, listed[listed.length - 1]?.timestampMs ?? since) : since,
    t: "digest",
    v: 1,
  };
  if (oldest > 0) digest.oldest = oldest;
  lastDigestMs = now;
  await publishBytes(waku, utf8Json(digest));
}

async function sendRange(waku: LightNode) {
  const now = Date.now();
  if (historyTarget === 0 || historyTarget >= historyFloor || now - lastRangeSendMs < 12_000) return;
  const until = historyFloor;
  const since = Math.max(historyTarget, until - HISTORY_SPAN_MS);
  const listed = postsIn(since, until).slice(0, MAX_DIGEST_IDS);
  lastRangeSendMs = now;
  historyFloor = since;
  await publishBytes(waku, utf8Json({ have: listed.map((post) => shortId(post.id)), since, t: "range", until, v: 1 }));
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
    await sendDigest(waku, "joined").catch(() => undefined);
    const followUp = setTimeout(() => {
      void sendDigest(waku, "follow-up").catch(() => undefined);
    }, 8_000);
    const history = setInterval(() => {
      void sendRange(waku).catch(() => undefined);
      if (Date.now() - lastDigestMs > 60_000) void sendDigest(waku, "periodic").catch(() => undefined);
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
    .map((post) => bytesToBase64(encodeWire(post)));
}

// Snapshots come from this device's private storage and were verified before they were saved.
export function restorePosts(wires: string[], nowMs = Date.now()): number {
  let restored = 0;
  for (const wire of wires) {
    try {
      const post = parseWire(base64ToBytes(wire));
      if (post.forum !== FORUM || post.timestampMs > nowMs + 10 * 60 * 1000 || held.has(post.id)) continue;
      held.set(post.id, post);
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
        if (force && Date.now() - lastDigestMs > 5_000) void sendDigest(waku, "catch-up");
      })
      .catch(() => undefined);
    return toFeed([...held.values()], nowMs);
  }
  try {
    const waku = await node();
    const work = forumWork(waku);
    if (force && nowMs - lastDigestMs > 5_000) void sendDigest(waku, "catch-up");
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

async function deliver(post: ForumerPost, bytes: Uint8Array): Promise<{ id: string; author: string }> {
  const author = fingerprintOf(post);
  if (!personaAllowed(author)) {
    throw new ForumerError("That persona has sent enough through this phone for an hour.", 429);
  }
  const waku = await node();
  remember(post);
  const sent = await publishBytes(waku, bytes);
  if (!sent) throw new ForumerError("The message was signed, but logos.dev did not take it.", 502);
  notePersona(author);
  return { id: post.id, author: authorDisplay(post) };
}

export async function publishReply(wireBase64: string, nowMs = Date.now()): Promise<{ id: string; author: string }> {
  const bytes = base64ToBytes(wireBase64);
  const post = parseWire(bytes);
  if (post.kind !== "reply") throw new ForumerError("This page sends comments, not new topics.");
  checked(post, nowMs);
  const parent = held.get(post.parent);
  const placement = placementProblem(post, parent);
  if (placement) throw new ForumerError(placement);
  return deliver(post, bytes);
}

export async function publishTopic(wireBase64: string, nowMs = Date.now()): Promise<{ id: string; author: string }> {
  const bytes = base64ToBytes(wireBase64);
  const post = parseWire(bytes);
  if (post.kind !== "post") throw new ForumerError("A topic needs a title.");
  checked(post, nowMs);
  return deliver(post, bytes);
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
