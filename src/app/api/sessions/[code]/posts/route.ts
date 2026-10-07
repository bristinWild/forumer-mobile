import { errorResponse, readJson } from "@/lib/api";
import { addPost } from "@/lib/store";

export async function POST(request: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await ctx.params;
    const body = await readJson(request);
    const session = await addPost({
      code,
      participantId: body.participantId,
      token: body.token,
      body: body.body,
    });
    return Response.json(session);
  } catch (error) {
    return errorResponse(error);
  }
}
