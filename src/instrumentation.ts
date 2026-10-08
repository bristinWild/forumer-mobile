export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { phoneOriginsFromHost } = await import("./lib/lan-address");
  const phone = phoneOriginsFromHost("43123")[0];
  if (phone) console.log(`Phone: ${phone}/`);
}
