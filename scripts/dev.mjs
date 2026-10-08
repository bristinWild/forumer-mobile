import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectLanAddress } from "./lan.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = "43123";
const phoneFile = join(root, "public", "phone.json");
const originFile = join(root, ".phone-origin");

function publish(url) {
  const href = url.endsWith("/") ? url : `${url}/`;
  mkdirSync(join(root, "public"), { recursive: true });
  writeFileSync(phoneFile, `${JSON.stringify({ url: href })}\n`);
  try {
    const host = new URL(href).hostname;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) writeFileSync(originFile, `${host}\n`);
    else rmSync(originFile, { force: true });
  } catch {
    rmSync(originFile, { force: true });
  }
  console.log(`\nPhone: ${href}\n`);
  return href;
}

const lan = detectLanAddress();
if (lan) publish(`http://${lan}:${port}/`);
else {
  rmSync(phoneFile, { force: true });
  rmSync(originFile, { force: true });
}

const env = { ...process.env };
if (lan) env.PHONE_ORIGIN = lan;
else delete env.PHONE_ORIGIN;

const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "0.0.0.0", "-p", port], {
  stdio: "inherit",
  env,
  cwd: root,
});

let tunnel;
if (!lan) {
  tunnel = spawn(
    "ssh",
    [
      "-T",
      "-o",
      "StrictHostKeyChecking=no",
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "BatchMode=yes",
      "-R",
      `80:127.0.0.1:${port}`,
      "nokey@localhost.run",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let buffer = "";
  let published = false;
  const onData = (chunk) => {
    buffer += chunk.toString();
    const match = buffer.match(/https:\/\/[a-z0-9.-]+\.(?:lhr\.life|localhost\.run)/i);
    if (!match || published) return;
    published = true;
    publish(match[0]);
  };
  tunnel.stdout.on("data", onData);
  tunnel.stderr.on("data", onData);
}

function stop(signal) {
  child.kill(signal);
  tunnel?.kill(signal);
}

process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
child.on("exit", (code) => {
  tunnel?.kill("SIGTERM");
  process.exit(code ?? 0);
});
