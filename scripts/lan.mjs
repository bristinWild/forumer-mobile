import { execFileSync } from "node:child_process";
import os from "node:os";

export function usableLan(ip) {
  return (
    /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) &&
    !ip.startsWith("127.") &&
    !ip.startsWith("169.254.") &&
    !ip.startsWith("172.30.")
  );
}

function read(command, args) {
  const binary = command === "ipconfig" ? "/usr/sbin/ipconfig" : "/usr/sbin/networksetup";
  try {
    return execFileSync(binary, args, { encoding: "utf8", timeout: 2000 });
  } catch {
    return "";
  }
}

export function detectLanAddress() {
  if (process.platform === "darwin") {
    const ports = read("networksetup", ["-listallhardwareports"]);
    const device = ports.match(/Hardware Port:\s*(?:Wi-Fi|AirPort)[\s\S]*?Device:\s*(\S+)/i)?.[1];
    const ifaces = [...new Set([device, "en0", "en1"].filter(Boolean))];
    for (const iface of ifaces) {
      const address = read("ipconfig", ["getifaddr", iface]).trim();
      if (usableLan(address)) return address;
    }
    const fromService = read("networksetup", ["-getinfo", "Wi-Fi"]).match(/IP address:\s*(\d+\.\d+\.\d+\.\d+)/)?.[1];
    if (fromService && usableLan(fromService)) return fromService;
  }

  let best = "";
  let bestScore = 0;
  for (const [iface, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if ((address.family !== "IPv4" && address.family !== 4) || address.internal) continue;
      if (!usableLan(address.address)) continue;
      const score = scoreInterface(iface, address.address);
      if (score > bestScore) {
        best = address.address;
        bestScore = score;
      }
    }
  }
  return best;
}

function scoreInterface(iface, ip) {
  const name = iface.toLowerCase();
  let score = 10;
  if (ip.startsWith("192.168.")) score += 50;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 40;
  else if (ip.startsWith("10.")) score += 15;
  if (name === "en0") score += 200;
  else if (/^en\d+$/.test(name)) score += 20;
  else if (name === "wlan0" || name === "wifi" || name.startsWith("wl")) score += 20;
  if (/^(utun|awdl|llw|bridge|vpn|ipsec|ppp|docker|vboxnet|vmnet|tailscale)/.test(name)) score -= 80;
  return score;
}
