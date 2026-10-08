import type { Disclosure } from "@/lib/forumer/codec";

export type SigningProfile = {
  seed: string;
  disclosure: Disclosure;
  alias: string;
  showFingerprint: boolean;
};

export function parseSigningProfile(raw: string | null): SigningProfile | null {
  if (!raw) return null;
  if (/^[0-9a-f]{64}$/.test(raw)) {
    return { seed: raw, disclosure: "persona", alias: "", showFingerprint: true };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.seed !== "string" || !/^[0-9a-f]{64}$/.test(record.seed)) return null;
  const disclosure: Disclosure =
    record.disclosure === "alias" || record.disclosure === "anonymous" ? record.disclosure : "persona";
  return {
    seed: record.seed,
    disclosure,
    alias: typeof record.alias === "string" ? record.alias : "",
    showFingerprint: record.showFingerprint !== false,
  };
}

export function serializeSigningProfile(profile: SigningProfile): string {
  return JSON.stringify({
    seed: profile.seed,
    disclosure: profile.disclosure,
    alias: profile.alias,
    showFingerprint: profile.showFingerprint,
  });
}
