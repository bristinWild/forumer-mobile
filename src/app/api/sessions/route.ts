import { errorResponse, readJson } from "@/lib/api";
import { createSession } from "@/lib/store";

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const session = await createSession({
      circleName: body.circleName,
      roomTarget: body.roomTarget,
      publisherTarget: body.publisherTarget,
    });
    return Response.json(session);
  } catch (error) {
    return errorResponse(error);
  }
}
