import { errorResponse } from "@/lib/api";
import { getSession } from "@/lib/store";

export async function GET(_request: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await ctx.params;
    const session = await getSession(code);
    return Response.json(session);
  } catch (error) {
    return errorResponse(error);
  }
}
