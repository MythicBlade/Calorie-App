import { NextResponse } from "next/server";
import { z } from "zod";
import {
  BadRequestError,
  PayloadTooLargeError,
  authorizeRequest,
  handleApiError,
} from "@/lib/api-utils";
import { getLocalToday } from "@/lib/date";
import { clearUserData, seedDemoData } from "@/lib/demo-seed";
import { YmdSchema } from "@/lib/types";

const DemoSeedBodySchema = z.object({
  today: YmdSchema.optional(),
});

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    let today = getLocalToday();
    const rawText = await req.text();
    if (rawText.length > 16 * 1024) {
      throw new PayloadTooLargeError("Request body exceeds 16 KB limit.");
    }
    if (rawText.trim()) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        throw new BadRequestError("Invalid JSON request body.");
      }
      const parsed = DemoSeedBodySchema.parse(parsedJson);
      if (parsed.today) today = parsed.today;
    }

    await seedDemoData(auth.userId, today);
    return NextResponse.json({ ok: true, today });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    await clearUserData(auth.userId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
