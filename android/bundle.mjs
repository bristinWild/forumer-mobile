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
  alias: {
    "@/lib/forumer/codec": join(root, "src/lib/forumer/codec.ts"),
  },
  logLevel: "info",
});
