import os from "os";
import type { NextRequest } from "next/server";
import { phoneOrigins } from "@/lib/host";

export async function GET(request: NextRequest) {
  const port = requestPort(request);
  const candidates = Object.entries(os.networkInterfaces()).flatMap(([iface, addresses]) =>
    (addresses ?? [])
      .filter((address) => {
        const family = address.family as string | number;
        return (family === "IPv4" || family === 4) && !address.internal;
      })
      .map((address) => ({ iface, address: address.address })),
  );
  return Response.json({
    localhost: request.nextUrl.hostname === "localhost" || request.nextUrl.hostname === "127.0.0.1",
    origins: phoneOrigins(candidates, port),
  });
}

function requestPort(request: NextRequest): string {
  if (request.nextUrl.port) return request.nextUrl.port;
  const host = request.headers.get("host") ?? "";
  const fromHost = host.match(/:(\d+)$/)?.[1];
  return fromHost || "43123";
}
