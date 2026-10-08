import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Phones on the same Wi-Fi open this dev server by IP, not localhost.
  allowedDevOrigins: ["127.0.0.1", "*.*.*.*", "**.lhr.life", "**.localhost.run"],
  // The Forumer light node talks TCP to logos.dev. Keep it out of the client bundle.
  serverExternalPackages: [
    "@waku/sdk",
    "@waku/core",
    "@waku/utils",
    "@waku/interfaces",
    "@waku/proto",
    "@waku/enr",
    "@libp2p/tcp",
  ],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
