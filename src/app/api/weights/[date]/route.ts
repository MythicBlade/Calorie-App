import { NextResponse } from "next/server";
import { authorizeRequest, handleApiError } from "@/lib/api-utils";
import { isValidYmd } from "@/lib/date";
import { deleteWeightLog } from "@/lib/db";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ date: string }> }
) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;
    const { date } = await context.params;
    if (!isValidYmd(date)) {
      return NextResponse.json(
        { error: "Invalid date format" },
        { status: 400 }
      );
    }

    const result = await deleteWeightLog(auth.userId, date);
    if (!result.deleted) {
      return NextResponse.json(
        { error: "Weight log not found" },
        { status: 404 }
      );
    }
    return NextResponse.json({ weights: result.weights });
  } catch (err) {
    return handleApiError(err);
  }
}
