import { NextResponse } from "next/server";
import {
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { deleteFoodLog, updateFoodLog } from "@/lib/db";
import { UpdateFoodLogSchema } from "@/lib/types";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;

    const body = await readJsonBody(req, 64 * 1024);
    const patch = UpdateFoodLogSchema.parse(body);
    const updated = await updateFoodLog(auth.userId, id, patch);

    if (!updated) {
      return NextResponse.json({ error: "Log entry not found" }, { status: 404 });
    }
    return NextResponse.json({ log: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;
    const { id } = await context.params;

    const deleted = await deleteFoodLog(auth.userId, id);
    if (!deleted) {
      return NextResponse.json({ error: "Log entry not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
