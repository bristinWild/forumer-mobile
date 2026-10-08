export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os");
  const { phoneOrigins } = await import("./lib/host");
  let preferred: string | null = null;
  if (process.platform === "darwin") {
    try {
      const address = execFileSync("/usr/sbin/ipconfig", ["getifaddr", "en0"], {
        encoding: "utf8",
        timeout: 1000,
      }).trim();
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) preferred = address;
    } catch {
      preferred = null;
    }
  }
  const candidates = Object.entries(os.networkInterfaces()).flatMap(([iface, addresses]) =>
    (addresses ?? [])
      .filter((address) => {
        const family = address.family as string | number;
        return (family === "IPv4" || family === 4) && !address.internal;
      })
      .map((address) => ({ iface, address: address.address })),
  );
  const phone = phoneOrigins(candidates, "43123", preferred)[0];
  if (phone) console.log(`Phone: ${phone}/`);
}
