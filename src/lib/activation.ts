export const PUBLISHER_STEPS = [
  {
    id: "catalog",
    title: "Add the Forumer catalog",
    detail:
      "On the computer: Basecamp → Settings → Package Repositories → paste the Forumer catalog → Add. This package is macOS and Linux desktop, not a phone install.",
  },
  {
    id: "forumer",
    title: "Install Forumer",
    detail:
      "Package Manager → Social → Forumer → Install. delivery_module and storage_module come from the official Logos catalog with it. Open Forumer from the sidebar.",
  },
  {
    id: "rln",
    title: "Install RLN Membership",
    detail:
      "Add the RLN registry URL, then install RLN Membership. The download is about 300 MB. Wait until the row says INSTALLED, then restart Basecamp if it is missing from the sidebar.",
  },
  {
    id: "password",
    title: "Set the wallet password",
    detail:
      "In RLN Membership, Get started, then enter the password twice. It protects the wallet on this computer. Do not type it into a phone.",
  },
  {
    id: "active",
    title: "Wait until it says Active",
    detail:
      "The wizard syncs, claims faucet funds, and registers. A few minutes is normal. If it stalls on Syncing, retry. If Get more tokens appears, the faucet timed out — tap it and wait again.",
  },
  {
    id: "verified",
    title: "Check the membership pill",
    detail:
      "Open the pill. Expect state Active, a leaf index, and rate limit 300. The block explorer often lags by hours, so the pill is the confirmation that counts tonight.",
  },
] as const;

export type StepId = (typeof PUBLISHER_STEPS)[number]["id"];

export type Role = "publisher" | "reader";

export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, 24);
}

export function nameError(name: string): string | null {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (trimmed.length < 1) return "Enter a name the room can call out.";
  if (trimmed.length > 24) return "Use 24 characters or fewer.";
  return null;
}

export function bodyError(body: string): string | null {
  const cleaned = body.trim();
  if (cleaned.length < 1) return "Write a short note first.";
  if (cleaned.length > 280) return "Keep it under 280 characters.";
  return null;
}

export function circleNameError(name: string): string | null {
  const cleaned = name.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2) return "Name the circle so the room knows where it is.";
  if (cleaned.length > 48) return "Use 48 characters or fewer.";
  return null;
}

export function cleanCircleName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, 48);
}

export function clampTarget(value: unknown, fallback: number, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, Math.round(n)));
}

export function hasStep(steps: readonly StepId[], id: StepId): boolean {
  return steps.includes(id);
}

export function isActivated(steps: readonly StepId[]): boolean {
  return steps.includes("active");
}

export function domainSlug(circleName: string): string {
  const slug = circleName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 24);
  return slug || "circle";
}

export function forumerLink(circleName: string): { domain: string; link: string } {
  const domain = domainSlug(circleName);
  const payload = toBase64Url(JSON.stringify({ domain }));
  return {
    domain,
    link: `basecamp://intent/forumer.open?p=${payload}`,
  };
}

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export type QueuePerson = {
  id: string;
  name: string;
  laptopAt: number | null;
  steps: StepId[];
  role: Role;
  atLaptop: boolean;
};

export function laptopQueue<T extends QueuePerson>(people: readonly T[]): T[] {
  return people
    .filter((person) => person.role === "publisher" && person.atLaptop && !isActivated(person.steps))
    .slice()
    .sort((a, b) => (a.laptopAt ?? 0) - (b.laptopAt ?? 0));
}

export function nextIncompleteStep(steps: readonly StepId[]): StepId | null {
  for (const step of PUBLISHER_STEPS) {
    if (!steps.includes(step.id)) return step.id;
  }
  return null;
}
