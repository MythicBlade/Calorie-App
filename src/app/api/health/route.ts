import { NextResponse } from "next/server";
import { authorizeRequest, handleApiError } from "@/lib/api-utils";
import { isPasscodeEnabled } from "@/lib/auth";
import { ensureDbReady } from "@/lib/db";
import { isGeminiConfigured } from "@/lib/gemini";
import { isUsdaConfigured } from "@/lib/usda";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;
    await ensureDbReady();

    return NextResponse.json({
      ok: true,
      geminiConfigured: isGeminiConfigured(),
      usdaConfigured: isUsdaConfigured(),
      passcodeEnabled: isPasscodeEnabled(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
