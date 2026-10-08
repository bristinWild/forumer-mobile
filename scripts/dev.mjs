import { execFileSync, spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const originFile = join(root, ".phone-origin");

function usable(ip) {
  return (
    /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) &&
    !ip.startsWith("127.") &&
    !ip.startsWith("169.254.") &&
    !ip.startsWith("172.30.")
  );
}

function wifiAddress() {
  if (process.platform !== "darwin") return "";
  try {
    const info = execFileSync("/usr/sbin/networksetup", ["-getinfo", "Wi-Fi"], {
      encoding: "utf8",
      timeout: 1000,
    });
    const fromService = info.match(/IP address:\s*(\d+\.\d+\.\d+\.\d+)/)?.[1];
    if (fromService && usable(fromService)) return fromService;
  } catch {
    // The Wi-Fi service can be missing. The interface address is the fallback.
  }
  for (const iface of ["en0", "en1"]) {
    try {
      const address = execFileSync("/usr/sbin/ipconfig", ["getifaddr", iface], {
        encoding: "utf8",
        timeout: 1000,
      }).trim();
      if (usable(address)) return address;
    } catch {
      continue;
    }
  }
  return "";
}

const discovered = wifiAddress();
const inherited = (process.env.PHONE_ORIGIN ?? "").trim();
const phone = discovered || (usable(inherited) ? inherited : "");

if (phone) {
  writeFileSync(originFile, `${phone}\n`);
  console.log(`\nPhone: http://${phone}:43123/\n`);
} else {
  rmSync(originFile, { force: true });
}

const env = { ...process.env };
if (phone) env.PHONE_ORIGIN = phone;
else delete env.PHONE_ORIGIN;

const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "0.0.0.0", "-p", "43123"], {
  stdio: "inherit",
  env,
  cwd: root,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code) => process.exit(code ?? 0));
