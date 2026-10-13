import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = join(root, "android/app/src/main/assets/nodejs-project/main.js");
mkdirSync(dirname(outfile), { recursive: true });

await build({
  entryPoints: [join(root, "android/node/phone-node.ts")],
  outfile,
  bundle: true,
  platform: "node",
  target: "node18",
  format: "cjs",
  banner: {
    js: `(() => {
  const os = require("node:os");
  const original = os.networkInterfaces.bind(os);
  os.networkInterfaces = () => {
    try {
      const found = original();
      if (found && Object.keys(found).length > 0) return found;
    } catch {}
    return { lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }] };
  };
})();`,
  },
  alias: {
    "@/lib/forumer/codec": join(root, "src/lib/forumer/codec.ts"),
    "@/lib/forumer/network": join(root, "src/lib/forumer/network.ts"),
  },
  logLevel: "info",
});
