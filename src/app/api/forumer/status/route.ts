import { getRelayStatus } from "@/lib/forumer/network";

export async function GET() {
  const status = await getRelayStatus();
  return Response.json(status);
}
