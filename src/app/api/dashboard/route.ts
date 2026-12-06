import { NextResponse } from "next/server";
import {
  BadRequestError,
  authorizeRequest,
  handleApiError,
} from "@/lib/api-utils";
import {
  computeAdaptiveState,
  computeMacroTargets,
  round1,
} from "@/lib/adaptive-engine";
import { getLocalToday, isValidYmd } from "@/lib/date";
import {
  getDailyIntakeSamples,
  getDayMeta,
  getUserSettings,
  listFoodLogsByDate,
  listWeightLogs,
} from "@/lib/db";

export async function GET(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const url = new URL(req.url);
    const rawDate = url.searchParams.get("date");
    const rawToday = url.searchParams.get("today");

    if (rawDate !== null && !isValidYmd(rawDate)) {
      throw new BadRequestError("Invalid date query parameter.");
    }
    if (rawToday !== null && !isValidYmd(rawToday)) {
      throw new BadRequestError("Invalid today query parameter.");
    }

    const today = rawToday ?? getLocalToday();
    const date = rawDate ?? today;

    const [logs, dayMeta, settings, weightLogs, dailyIntake] = await Promise.all([
      listFoodLogsByDate(auth.userId, date),
      getDayMeta(auth.userId, date),
      getUserSettings(auth.userId),
      listWeightLogs(auth.userId),
      getDailyIntakeSamples(auth.userId),
    ]);

    const totals = logs.reduce(
      (acc, l) => {
        acc.kcal += l.kcal;
        acc.protein_g += l.protein_g;
        acc.carbs_g += l.carbs_g;
        acc.fat_g += l.fat_g;
        return acc;
      },
      { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
    );
    totals.kcal = Math.round(totals.kcal);
    totals.protein_g = round1(totals.protein_g);
    totals.carbs_g = round1(totals.carbs_g);
    totals.fat_g = round1(totals.fat_g);

    const macroTargets = computeMacroTargets(
      settings.daily_kcal_target,
      settings.protein_target_g,
      settings.carb_fat_ratio
    );

    const adaptive = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings,
      asOfDate: today,
    });

    return NextResponse.json({
      date,
      today,
      logs,
      dayMeta,
      totals,
      settings,
      macroTargets,
      checkinDue: adaptive.checkinProposal.due,
      estimatedTdeeKcal: adaptive.estimatedTdeeKcal,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
