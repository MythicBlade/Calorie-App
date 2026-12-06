import { NextResponse } from "next/server";
import {
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { kgToLbs } from "@/lib/adaptive-engine";
import { listWeightLogs, upsertWeightLog } from "@/lib/db";
import { UpsertWeightInputSchema } from "@/lib/types";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const weights = await listWeightLogs(auth.userId);
    return NextResponse.json({ weights });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 32 * 1024);
    const parsed = UpsertWeightInputSchema.parse(body);
    const scaleWeightLbs =
      parsed.unit === "kg" ? kgToLbs(parsed.scale_weight) : parsed.scale_weight;

    const weights = await upsertWeightLog(
      auth.userId,
      parsed.date,
      scaleWeightLbs
    );
    return NextResponse.json({ weights }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
