import { getFeed } from "@/lib/forumer/network";

export const runtime = "nodejs";

export async function GET() {
  const feed = await getFeed();
  return Response.json(feed);
}
