export function isUsableLan(ip: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  if (ip.startsWith("127.") || ip.startsWith("169.254.") || ip.startsWith("172.30.")) return false;
  return true;
}

export function readWifiAddress(read: (command: string, args: string[]) => string | null): string | null {
  const info = read("networksetup", ["-getinfo", "Wi-Fi"]);
  const fromService = info?.match(/IP address:\s*(\d+\.\d+\.\d+\.\d+)/)?.[1];
  if (fromService && isUsableLan(fromService)) return fromService;
  for (const iface of ["en0", "en1"]) {
    const address = read("ipconfig", ["getifaddr", iface])?.trim();
    if (address && isUsableLan(address)) return address;
  }
  return null;
}

export type HostCandidate = { iface: string; address: string };

export function publishedPhoneLink(raw: string): string | null {
  const compact = raw.trim();
  if (!compact) return null;
  try {
    const url = new URL(compact);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const host = url.hostname;
    if (!host || host === "localhost" || host.endsWith(".localhost")) return null;
    if (host.startsWith("127.") || host.startsWith("169.254.") || host.startsWith("172.30.")) return null;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return isUsableLan(host) ? `${url.origin}/` : null;
    return `${url.origin}/`;
  } catch {
    return null;
  }
}

export function phoneLinkFromInput(raw: string): string | null {
  const compact = raw.replace(/\s+/g, "");
  if (!compact) return null;
  const withScheme = /^https?:\/\//i.test(compact) ? compact : `http://${compact}`;
  try {
    const url = new URL(withScheme);
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname)) return null;
    if (url.hostname.startsWith("172.30.") || url.hostname.startsWith("127.")) return null;
    if (!url.port) url.port = "43123";
    return `${url.origin}/`;
  } catch {
    return null;
  }
}

export function phoneOrigins(candidates: HostCandidate[], port: string, preferredAddress?: string | null): string[] {
  const ranked = candidates
    .map((candidate) => ({ candidate, score: scoreAddress(candidate) }))
    .filter((item) => item.score !== 0)
    .sort((a, b) => b.score - a.score || a.candidate.iface.localeCompare(b.candidate.iface))
    .map((item) => `http://${item.candidate.address}:${port}`);
  if (!preferredAddress || !isUsableLan(preferredAddress)) return ranked;
  const preferred = `http://${preferredAddress}:${port}`;
  return [preferred, ...ranked.filter((origin) => origin !== preferred)];
}

function scoreAddress(candidate: HostCandidate): number {
  const ip = candidate.address;
  const name = candidate.iface.toLowerCase();
  if (ip.startsWith("127.") || ip.startsWith("169.254.") || ip.startsWith("172.30.")) return 0;

  let score = 10;
  if (ip.startsWith("192.168.")) score += 50;
  else if (isPrivate172(ip)) score += 40;
  else if (ip.startsWith("10.")) score += 15;

  if (name === "en0") score += 200;
  else if (/^en\d+$/.test(name)) score += 20;
  else if (name === "wlan0" || name === "wifi" || name.startsWith("wl")) score += 20;

  if (/^(utun|awdl|llw|bridge|vpn|ipsec|ppp|docker|vboxnet|vmnet|tailscale)/.test(name)) score -= 80;
  return score;
}

function isPrivate172(ip: string): boolean {
  const match = /^172\.(\d+)\./.exec(ip);
  if (!match) return false;
  const second = Number(match[1]);
  return second >= 16 && second <= 31;
}
