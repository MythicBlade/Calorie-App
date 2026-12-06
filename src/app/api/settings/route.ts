import { NextResponse } from "next/server";
import {
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import { computeMacroTargets } from "@/lib/adaptive-engine";
import { getUserSettings, updateUserSettings } from "@/lib/db";
import { UpdateSettingsSchema } from "@/lib/types";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const settings = await getUserSettings(auth.userId);
    const macroTargets = computeMacroTargets(
      settings.daily_kcal_target,
      settings.protein_target_g,
      settings.carb_fat_ratio
    );
    return NextResponse.json({ settings, macroTargets });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 32 * 1024);
    const parsed = UpdateSettingsSchema.parse(body);
    const settings = await updateUserSettings(auth.userId, parsed);
    const macroTargets = computeMacroTargets(
      settings.daily_kcal_target,
      settings.protein_target_g,
      settings.carb_fat_ratio
    );
    return NextResponse.json({ settings, macroTargets });
  } catch (err) {
    return handleApiError(err);
  }
}
