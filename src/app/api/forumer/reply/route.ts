import { readJson } from "@/lib/api";
import { ForumerError } from "@/lib/forumer/codec";
import { publishReply } from "@/lib/forumer/network";

export const runtime = "nodejs";

const ipHits = new Map<string, number[]>();

function allow(bucket: Map<string, number[]>, key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (bucket.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= limit) {
    bucket.set(key, recent);
    return false;
  }
  recent.push(now);
  bucket.set(key, recent);
  return true;
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "local";
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const wire = body.wire;
    if (typeof wire !== "string") {
      return Response.json({ error: "The phone did not send a signed comment." }, { status: 400 });
    }
    if (!allow(ipHits, clientKey(request), 40, 10 * 60 * 1000)) {
      return Response.json({ error: "Too many comments from this network. Wait a few minutes." }, { status: 429 });
    }
    const result = await publishReply(wire);
    return Response.json(result);
  } catch (error) {
    if (error instanceof ForumerError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error(error);
    return Response.json({ error: "The Forumer relay hit a problem. Try again." }, { status: 500 });
  }
}
