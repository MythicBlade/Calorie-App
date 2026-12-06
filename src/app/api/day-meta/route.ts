import { NextResponse } from "next/server";
import {
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { setDayFasting } from "@/lib/db";
import { DayMetaInputSchema } from "@/lib/types";

export async function PUT(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 32 * 1024);
    const parsed = DayMetaInputSchema.parse(body);
    const dayMeta = await setDayFasting(
      auth.userId,
      parsed.date,
      parsed.is_fasting,
      parsed.notes
    );
    return NextResponse.json({ dayMeta });
  } catch (err) {
    return handleApiError(err);
  }
}
