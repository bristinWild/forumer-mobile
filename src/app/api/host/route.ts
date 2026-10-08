import { connection } from "next/server";
import type { NextRequest } from "next/server";
import { phoneOriginsFromHost } from "@/lib/lan-address";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  await connection();
  return Response.json({
    localhost: request.nextUrl.hostname === "localhost" || request.nextUrl.hostname === "127.0.0.1",
    origins: phoneOriginsFromHost(requestPort(request)),
  });
}

function requestPort(request: NextRequest): string {
  if (request.nextUrl.port) return request.nextUrl.port;
  const host = request.headers.get("host") ?? "";
  const fromHost = host.match(/:(\d+)$/)?.[1];
  return fromHost || "43123";
}
