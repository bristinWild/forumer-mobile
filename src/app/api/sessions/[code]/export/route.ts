import { errorResponse } from "@/lib/api";
import { getSession, sessionCsv } from "@/lib/store";

export async function GET(_request: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await ctx.params;
    const session = await getSession(code);
    const csv = sessionCsv(session);
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="circle-${session.code}.csv"`,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
