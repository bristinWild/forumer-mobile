import { errorResponse, readJson } from "@/lib/api";
import { updateParticipant } from "@/lib/store";

export async function POST(request: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await ctx.params;
    const body = await readJson(request);
    const session = await updateParticipant({
      code,
      participantId: body.participantId,
      token: body.token,
      step: body.step,
      on: body.on,
      atLaptop: body.atLaptop,
    });
    return Response.json(session);
  } catch (error) {
    return errorResponse(error);
  }
}
