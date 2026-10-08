import { execFileSync } from "node:child_process";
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
    origins: phoneOrigins(candidates, port, wifiAddress()),
  });
}

function wifiAddress(): string | null {
  if (process.platform !== "darwin") return null;
  for (const iface of ["en0", "en1"]) {
    try {
      const address = execFileSync("/usr/sbin/ipconfig", ["getifaddr", iface], {
        encoding: "utf8",
        timeout: 1000,
      }).trim();
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return address;
    } catch {
      continue;
    }
  }
  return null;
}

function requestPort(request: NextRequest): string {
  if (request.nextUrl.port) return request.nextUrl.port;
  const host = request.headers.get("host") ?? "";
  const fromHost = host.match(/:(\d+)$/)?.[1];
  return fromHost || "43123";
}
