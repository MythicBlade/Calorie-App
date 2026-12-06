import { NextResponse } from "next/server";
import {
  BadRequestError,
  authorizeRequest,
  handleApiError,
} from "@/lib/api-utils";
import {
  computeAdaptiveState,
  computeMacroTargets,
} from "@/lib/adaptive-engine";
import { getLocalToday, isValidYmd } from "@/lib/date";
import {
  getDailyIntakeSamples,
  getUserSettings,
  listCheckinHistory,
  listWeightLogs,
} from "@/lib/db";
import { isGeminiConfigured } from "@/lib/gemini";
import { isUsdaConfigured } from "@/lib/usda";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const url = new URL(req.url);
    const asOfParam = url.searchParams.get("asOf");
    if (asOfParam !== null && !isValidYmd(asOfParam)) {
      throw new BadRequestError("Invalid asOf query parameter.");
    }
    const asOfDate = asOfParam ?? getLocalToday();

    const [weightLogs, dailyIntake, settings, checkinHistory] =
      await Promise.all([
        listWeightLogs(auth.userId),
        getDailyIntakeSamples(auth.userId),
        getUserSettings(auth.userId),
        listCheckinHistory(auth.userId, 15),
      ]);

    const adaptiveState = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings,
      asOfDate,
    });

    const macroTargets = computeMacroTargets(
      settings.daily_kcal_target,
      settings.protein_target_g,
      settings.carb_fat_ratio
    );

    return NextResponse.json({
      trendSeries: adaptiveState.trendSeries,
      weightLogs,
      adaptiveState,
      settings,
      macroTargets,
      checkinHistory,
      apiStatus: {
        geminiConfigured: isGeminiConfigured(),
        usdaConfigured: isUsdaConfigured(),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
