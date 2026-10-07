import { errorResponse, readJson } from "@/lib/api";
import { joinSession } from "@/lib/store";

export async function POST(request: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await ctx.params;
    const body = await readJson(request);
    const result = await joinSession({
      code,
      name: body.name,
      role: body.role,
    });
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}
