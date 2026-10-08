import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { isUsableLan, phoneOrigins, publishedPhoneLink, readWifiAddress, type HostCandidate } from "@/lib/host";

export function phoneOriginsFromHost(port: string): string[] {
  const preferred = [readWifiAddress(readCommand), readEnv("PHONE_ORIGIN"), readOriginFile()].find((ip) =>
    ip ? isUsableLan(ip) : false,
  );
  return phoneOrigins(interfaceCandidates(), port, preferred ?? null);
}

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim();
  return value || null;
}

function readOriginFile(): string | null {
  try {
    const value = readFileSync(join(process.cwd(), ".phone-origin"), "utf8").trim();
    return value || null;
  } catch {
    return null;
  }
}

export function readPublishedPhoneUrl(): string | null {
  try {
    const parsed = JSON.parse(readFileSync(join(process.cwd(), "public", "phone.json"), "utf8")) as { url?: unknown };
    return typeof parsed.url === "string" ? publishedPhoneLink(parsed.url) : null;
  } catch {
    return null;
  }
}

function readCommand(command: string, args: string[]): string | null {
  const binary = command === "ipconfig" ? "/usr/sbin/ipconfig" : "/usr/sbin/networksetup";
  try {
    return execFileSync(binary, args, { encoding: "utf8", timeout: 1000 });
  } catch {
    return null;
  }
}

function interfaceCandidates(): HostCandidate[] {
  return Object.entries(os.networkInterfaces()).flatMap(([iface, addresses]) =>
    (addresses ?? [])
      .filter((address) => {
        const family = address.family as string | number;
        return (family === "IPv4" || family === 4) && !address.internal;
      })
      .map((address) => ({ iface, address: address.address })),
  );
}
