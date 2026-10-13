import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
  assertFresh,
  base64ToBytes,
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

const LOOKBACK_MS = 24 * 60 * 60 * 1000 - 60_000;
const CACHE_MS = 20_000;
const DIAL_TIMEOUT_MS = 12_000;
const QUERY_TIMEOUT_MS = 12_000;

const routingInfo = {
  clusterId: CLUSTER_ID,
  shardId: SHARD_ID,
  pubsubTopic: PUBSUB_TOPIC,
};

type CacheEntry = {
  at: number;
  feed: FeedResponse;
  posts: ForumerPost[];
};

let booting: Promise<LightNode> | null = null;
let cache: CacheEntry | null = null;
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
    networkConfig: { clusterId: CLUSTER_ID, numShardsInCluster: 8 },
    discovery: { dns: false, peerExchange: false, peerCache: false },
    // js-waku's default node only speaks WebSocket. logos.dev store nodes are TCP.
    libp2p: { transports: [tcp()] },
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

async function queryStore(waku: LightNode, nowMs: number): Promise<ForumerPost[]> {
  if (!waku.store) throw new ForumerError("The Forumer relay has no store client.", 503);
  const decoder = createDecoder(CONTENT_TOPIC, routing());
  const posts: ForumerPost[] = [];
  const seen = new Set<string>();
  const query = (async () => {
    for await (const batch of waku.store.queryGenerator([decoder], {
      timeStart: new Date(nowMs - LOOKBACK_MS),
      paginationForward: false,
      paginationLimit: 80,
    })) {
      const messages = await Promise.all(batch);
      for (const message of messages) {
        if (!message?.payload) continue;
        const post = readPayload(message.payload, nowMs);
        if (!post || seen.has(post.id)) continue;
        seen.add(post.id);
        posts.push(post);
      }
      if (posts.length >= 240) break;
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ForumerError("The logos.dev store node did not answer in time.", 504)), QUERY_TIMEOUT_MS);
  });
  try {
    await Promise.race([query, timeout]);
  } finally {
    clearTimeout(timer);
  }
  return posts;
}

function toFeed(posts: ForumerPost[], nowMs: number, error?: string): FeedResponse {
  const topics = posts
    .filter((post) => post.kind === "post")
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, 40)
    .map(toFeedTopic);
  const replies = posts
    .filter((post) => post.kind === "reply")
    .sort((a, b) => a.timestampMs - b.timestampMs)
    .slice(-200)
    .map(toFeedReply);
  const status = error ? "unreachable" : topics.length === 0 && replies.length === 0 ? "empty" : "ok";
  return { status, error, fetchedAt: nowMs, topics, replies };
}

export async function getFeed(force = false): Promise<FeedResponse> {
  const nowMs = Date.now();
  if (!force && cache && nowMs - cache.at < (cache.feed.status === "unreachable" ? 5_000 : CACHE_MS)) {
    return cache.feed;
  }
  try {
    const waku = await node();
    const posts = await queryStore(waku, nowMs);
    const feed = toFeed(posts, nowMs);
    cache = { at: nowMs, feed, posts };
    return feed;
  } catch (error) {
    const message =
      error instanceof ForumerError
        ? error.message
        : error instanceof Error && error.message
          ? `Could not reach a logos.dev store node from this computer. ${error.message}`
          : "Could not reach a logos.dev store node from this computer.";
    const feed = toFeed([], nowMs, message);
    cache = { at: nowMs, feed, posts: [] };
    return feed;
  }
}

export async function publishReply(wireBase64: string, nowMs = Date.now()): Promise<{ id: string; author: string }> {
  const bytes = base64ToBytes(wireBase64);
  const post = parseWire(bytes);
  if (post.kind !== "reply") throw new ForumerError("This page sends comments, not new topics.");
  if (post.forum !== FORUM) throw new ForumerError("Comments from here go to the public forum.");
  if (post.disclosure !== "persona" && post.disclosure !== "alias" && post.disclosure !== "anonymous") {
    throw new ForumerError("That comment does not say how it is signed.");
  }
  verifyPost(post);
  assertFresh(post.timestampMs, nowMs);
  const parent = cache?.posts.find((item) => item.id === post.parent);
  const placement = placementProblem(post, parent);
  if (placement) throw new ForumerError(placement);
  const author = fingerprintOf(post);
  if (!personaAllowed(author)) {
    throw new ForumerError("That persona has sent enough comments through this relay for an hour.", 429);
  }

  const waku = await node();
  if (!waku.lightPush) throw new ForumerError("The Forumer relay has no way to send yet.", 503);
  try {
    await waitForRemotePeer(waku, [Protocols.LightPush], DIAL_TIMEOUT_MS);
  } catch {
    throw new ForumerError("No logos.dev peer is ready to take a comment. Try again in a moment.", 503);
  }
  const encoder = createEncoder({
    contentTopic: CONTENT_TOPIC,
    routingInfo: routing(),
    ephemeral: false,
  });
  const result = await waku.lightPush.send(encoder, { payload: bytes });
  if (result.successes.length === 0) {
    const reason = result.failures[0]?.error ?? "no peer accepted the comment";
    throw new ForumerError(`The comment was signed, but logos.dev did not take it (${reason}).`, 502);
  }
  notePersona(author);
  cache = null;
  return { id: post.id, author };
}

function fingerprintOf(post: ForumerPost): string {
  return fingerprint(post.publicKey);
}
