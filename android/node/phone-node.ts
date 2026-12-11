import { createHmac, timingSafeEqual } from "node:crypto";
import { setServers } from "node:dns";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { authorDisplay, bytesToBase64, fingerprint, ForumerError, fromHex, publicKeyFromSeed, signPersonaReply, signPersonaTopic, type Disclosure } from "@/lib/forumer/codec";
import { getFeed, getRelayStatus, hasAuthor, heldVersion, pendingIds, publishReply, publishTopic, restorePosts, snapshotPosts, startForumSync } from "@/lib/forumer/network";
import { protocolConstants } from "@/lib/forumer/codec";

try {
  setServers(["8.8.8.8", "1.1.1.1"]);
} catch (error) {
  console.error(error);
}

const port = 17331;
const token = process.argv[2] ?? "";
const projectDir = dirname(process.argv[1] ?? ".");
const htmlPath = join(projectDir, "phone.html");
const tokenReady = /^[0-9a-f]{64}$/.test(token);
if (!tokenReady) console.error("Logos Forumer refused to start without a local access token.");

// Outside nodejs-project, which the app replaces on every update.
const snapshotPath = join(projectDir, "..", "forumer-posts.json");
let savedVersion = -1;

function restoreSnapshot() {
  try {
    const parsed = JSON.parse(readFileSync(snapshotPath, "utf8")) as { posts?: unknown };
    const wires = Array.isArray(parsed.posts) ? parsed.posts.filter((item): item is string => typeof item === "string") : [];
    console.log(`Logos Forumer restored ${restorePosts(wires)} saved posts`);
  } catch {
    return;
  }
  savedVersion = heldVersion();
}

function saveSnapshot() {
  const version = heldVersion();
  if (version === savedVersion) return;
  try {
    const temp = snapshotPath + ".tmp";
    writeFileSync(temp, JSON.stringify({ v: 1, savedAt: Date.now(), posts: snapshotPosts() }));
    renameSync(temp, snapshotPath);
    savedVersion = version;
  } catch (error) {
    console.error("Logos Forumer could not save posts", error);
  }
}

function send(response: ServerResponse, status: number, body: unknown, type = "application/json; charset=utf-8") {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  response.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(payload);
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 64_000) {
        reject(new ForumerError("That comment is too large."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function disclosureOf(value: unknown): Disclosure {
  if (value === "alias" || value === "anonymous" || value === "persona") return value;
  throw new ForumerError("Choose persona, a name, or anonymous.");
}

function authorized(request: IncomingMessage): boolean {
  const header = request.headers["x-forumer-token"];
  const presented = Array.isArray(header) ? header[0] : header;
  if (!presented) return false;
  const given = Buffer.from(presented);
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const ASSETS: Record<string, string> = { ".png": "image/png", ".ttf": "font/ttf" };

function serveAsset(pathname: string, response: ServerResponse): boolean {
  const match = /^\/(logo\.png|fonts\/[A-Za-z0-9-]+\.ttf)$/.exec(pathname);
  if (!match) return false;
  try {
    const file = readFileSync(join(projectDir, match[1]));
    response.writeHead(200, { "content-type": ASSETS[match[1].slice(-4)], "cache-control": "public, max-age=86400" });
    response.end(file);
  } catch {
    send(response, 404, { error: "Not found." });
  }
  return true;
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method === "GET" && serveAsset(url.pathname, response)) return;
  // Lets the app check this server holds its token before handing the token over.
  if (request.method === "GET" && url.pathname === "/hello") {
    const nonce = url.searchParams.get("nonce") ?? "";
    if (!tokenReady || !/^[0-9a-f]{32}$/.test(nonce)) {
      send(response, 400, { error: "Not ready." });
      return;
    }
    send(response, 200, { proof: createHmac("sha256", token).update(nonce).digest("hex") });
    return;
  }
  if (!tokenReady) {
    send(response, 503, { error: "This phone did not prepare an access token." });
    return;
  }
  if (!authorized(request)) {
    send(response, 401, { error: "This phone did not authorize that request." });
    return;
  }
  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/phone.html")) {
    const page = readFileSync(htmlPath, "utf8").replaceAll("__FORUMER_TOKEN__", token);
    send(response, 200, page, "text/html; charset=utf-8");
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/status") {
    send(response, 200, await getRelayStatus());
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/feed") {
    send(response, 200, { ...(await getFeed(url.searchParams.get("force") === "1")), pending: pendingIds() });
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/who") {
    const parsed = JSON.parse(await readBody(request)) as { seed?: unknown; disclosure?: unknown; alias?: unknown; showFingerprint?: unknown };
    if (typeof parsed.seed !== "string" || !/^[0-9a-f]{64}$/.test(parsed.seed)) {
      throw new ForumerError("The signing key on this phone is missing.");
    }
    const disclosure = disclosureOf(parsed.disclosure);
    const alias = typeof parsed.alias === "string" ? parsed.alias : "";
    const publicKey = publicKeyFromSeed(fromHex(parsed.seed));
    const persona = fingerprint(publicKey);
    const author = authorDisplay({
      publicKey,
      disclosure,
      alias,
      showFingerprint: disclosure !== "anonymous",
    });
    send(response, 200, { author, persona });
    return;
  }
  if (request.method === "POST" && (url.pathname === "/api/reply" || url.pathname === "/api/topic")) {
    const parsed = JSON.parse(await readBody(request)) as {
      title?: unknown;
      body?: unknown;
      domains?: unknown;
      root?: unknown;
      parent?: unknown;
      seed?: unknown;
      disclosure?: unknown;
      alias?: unknown;
      showFingerprint?: unknown;
    };
    if (typeof parsed.seed !== "string" || !/^[0-9a-f]{64}$/.test(parsed.seed)) {
      throw new ForumerError("The signing key on this phone is missing.");
    }
    const disclosure = disclosureOf(parsed.disclosure);
    const alias = typeof parsed.alias === "string" ? parsed.alias : "";
    const showFingerprint = disclosure === "persona" ? true : disclosure === "alias" ? parsed.showFingerprint !== false : false;
    const seed = fromHex(parsed.seed);
    // A key's first post is mined a little harder so peers take it in the
    // lane they keep for costlier new keys (Forumer 0.2.4). Anonymous posts
    // use a one-time key and already carry more work.
    const powBits =
      disclosure === "anonymous" || hasAuthor(publicKeyFromSeed(seed))
        ? undefined
        : Math.max(protocolConstants().powPersona, protocolConstants().powPriority);
    if (url.pathname === "/api/topic") {
      if (typeof parsed.title !== "string") throw new ForumerError("A topic needs a title.");
      const domains = typeof parsed.domains === "string" ? parsed.domains.split(",") : [];
      const signed = await signPersonaTopic({
        title: parsed.title,
        body: typeof parsed.body === "string" ? parsed.body : "",
        domains,
        timestampMs: Date.now(),
        seed,
        disclosure,
        alias,
        showFingerprint,
        powBits,
        yieldEvery: 4_000,
      });
      send(response, 200, await publishTopic(bytesToBase64(signed.wire)));
      return;
    }
    if (typeof parsed.body !== "string" || typeof parsed.root !== "string" || typeof parsed.parent !== "string") {
      throw new ForumerError("A comment needs a topic and some text.");
    }
    const signed = await signPersonaReply({
      body: parsed.body,
      root: parsed.root,
      parent: parsed.parent,
      timestampMs: Date.now(),
      seed,
      disclosure,
      alias,
      showFingerprint,
      powBits,
      yieldEvery: 4_000,
    });
    send(response, 200, await publishReply(bytesToBase64(signed.wire)));
    return;
  }
  send(response, 404, { error: "Not found." });
}

const server = createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "The phone could not finish that.";
    const status = error instanceof ForumerError ? error.status : 500;
    if (!response.headersSent) send(response, status, { error: message });
    else response.end();
  });
});

server.on("clientError", (_error, socket) => {
  socket.destroy();
});
server.on("error", (error) => {
  console.error(error);
});
restoreSnapshot();
setInterval(saveSnapshot, 10_000).unref?.();
process.on("SIGTERM", () => {
  saveSnapshot();
  process.exit(0);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Logos Forumer listening on ${port}`);
  void startForumSync();
});
