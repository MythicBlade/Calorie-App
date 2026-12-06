import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ConflictError,
  authorizeRequest,
  handleApiError,
  readJsonBody,
} from "@/lib/api-utils";
import {
  computeAdaptiveState,
  computeMacroTargets,
} from "@/lib/adaptive-engine";
import { getLocalToday } from "@/lib/date";
import {
  getDailyIntakeSamples,
  getUserSettings,
  listWeightLogs,
  recordCheckinDecision,
} from "@/lib/db";
import { YmdSchema } from "@/lib/types";

const CheckinBodySchema = z.object({
  action: z.enum(["accept", "dismiss"]),
  asOf: YmdSchema.optional(),
});

export async function POST(req: Request) {
  try {
    const auth = await authorizeRequest(req);
    if (auth instanceof NextResponse) return auth;

    const body = await readJsonBody(req, 16 * 1024);
    const parsed = CheckinBodySchema.parse(body);
    const asOfDate = parsed.asOf ?? getLocalToday();

    const [weightLogs, dailyIntake, settings] = await Promise.all([
      listWeightLogs(auth.userId),
      getDailyIntakeSamples(auth.userId),
      getUserSettings(auth.userId),
    ]);

    const adaptiveState = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings,
      asOfDate,
    });

    const proposal = adaptiveState.checkinProposal;
    if (!proposal.due) {
      throw new ConflictError(
        "Weekly check-in is not currently due or eligible."
      );
    }

    const { history, settings: updatedSettings } = await recordCheckinDecision(
      auth.userId,
      {
        checkinDate: asOfDate,
        previousTdeeKcal: settings.current_tdee_kcal,
        newTdeeKcal: adaptiveState.estimatedTdeeKcal,
        previousTargetKcal: proposal.previousTargetKcal,
        proposedTargetKcal: proposal.proposedTargetKcal,
        status: parsed.action === "accept" ? "accepted" : "dismissed",
      }
    );

    const macroTargets = computeMacroTargets(
      updatedSettings.daily_kcal_target,
      updatedSettings.protein_target_g,
      updatedSettings.carb_fat_ratio
    );

    return NextResponse.json({
      history,
      settings: updatedSettings,
      macroTargets,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
