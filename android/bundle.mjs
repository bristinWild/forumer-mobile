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
  if (typeof globalThis.Event !== "function") {
    globalThis.Event = class Event {
      constructor(type, init) {
        this.type = String(type);
        this.bubbles = !!(init && init.bubbles);
        this.cancelable = !!(init && init.cancelable);
        this.defaultPrevented = false;
        this.detail = init && init.detail;
      }
      preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
      stopPropagation() {}
      stopImmediatePropagation() {}
    };
  }
  if (typeof globalThis.CustomEvent !== "function") {
    globalThis.CustomEvent = class CustomEvent extends globalThis.Event {
      constructor(type, init) {
        super(type, init);
        this.detail = init && init.detail;
      }
    };
  }
  if (typeof Promise.withResolvers !== "function") {
    Promise.withResolvers = function withResolvers() {
      var resolve;
      var reject;
      var promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      return { promise: promise, resolve: resolve, reject: reject };
    };
  }
  // nodejs-mobile has node:crypto but does not put Web Crypto on globalThis.
  // Noise and topic signing both call crypto.getRandomValues.
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== "function") {
    var nodeCrypto = require("node:crypto");
    var web = nodeCrypto.webcrypto;
    if (web && typeof web.getRandomValues === "function") {
      globalThis.crypto = web;
    } else {
      globalThis.crypto = {
        getRandomValues: function getRandomValues(array) {
          var bytes = nodeCrypto.randomBytes(array.byteLength);
          new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(bytes);
          return array;
        },
        randomUUID: function randomUUID() {
          return nodeCrypto.randomUUID();
        }
      };
    }
  }
  const fs = require("node:fs");
  const path = require("node:path");
  const os = require("node:os");
  function note(line) {
    try {
      const dir = path.dirname(process.argv[1] || ".");
      fs.appendFileSync(path.join(dir, "boot.log"), String(line) + "\\n");
    } catch {}
  }
  process.on("uncaughtException", (error) => note(error && error.stack || error));
  process.on("unhandledRejection", (error) => note(error && error.stack || error));
  setInterval(() => {}, 2147483647);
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
