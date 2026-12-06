import { NextResponse } from "next/server";
import {
  BadRequestError,
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { getLocalToday, isValidYmd } from "@/lib/date";
import { createFoodLogs, listFoodLogsByDate } from "@/lib/db";
import { CreateFoodLogsRequestSchema } from "@/lib/types";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const url = new URL(req.url);
    const dateParam = url.searchParams.get("date");
    if (dateParam !== null && !isValidYmd(dateParam)) {
      throw new BadRequestError("Invalid date query parameter.");
    }
    const date = dateParam ?? getLocalToday();

    const logs = await listFoodLogsByDate(auth.userId, date);
    return NextResponse.json({ date, logs });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 256 * 1024);
    const parsed = CreateFoodLogsRequestSchema.parse(body);
    const loggedAt = parsed.logged_at || new Date().toISOString();

    const result = await createFoodLogs(
      auth.userId,
      parsed.date,
      loggedAt,
      parsed.items
    );

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
