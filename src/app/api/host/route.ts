import os from "os";
import type { NextRequest } from "next/server";

export async function GET(request: NextRequest) {
  const port = request.nextUrl.port || (request.nextUrl.protocol === "https:" ? "443" : "80");
  const origins: string[] = [];
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      const family = address.family as string | number;
      const isV4 = family === "IPv4" || family === 4;
      if (!isV4 || address.internal) continue;
      origins.push(`http://${address.address}:${port}`);
    }
  }
  return Response.json({
    localhost: request.nextUrl.hostname === "localhost" || request.nextUrl.hostname === "127.0.0.1",
    origins,
  });
}
