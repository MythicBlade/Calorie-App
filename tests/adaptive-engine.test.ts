import { describe, expect, it } from "vitest";
import {
  computeAdaptiveState,
  computeMacroTargets,
  computeManualDailyTarget,
  computeTrendSeries,
  estimateMifflinStJeorTdee,
  evaluateCompliance,
  kgToLbs,
  lbsToKg,
  normalizeWeeklyRate,
} from "@/lib/adaptive-engine";
import { addDays } from "@/lib/date";
import type { UserSettings } from "@/lib/types";

function makeSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  return {
    user_id: "default-user",
    onboarding_completed: true,
    goal_type: "lose",
    weekly_rate_lbs: -1.0,
    goal_weight_lbs: 170,
    protein_target_g: 160,
    carb_fat_ratio: 0.55,
    current_tdee_kcal: 2200,
    initial_tdee_kcal: 2200,
    daily_kcal_target: 1700,
    min_kcal_floor: 1200,
    weight_unit: "lbs",
    last_checkin_date: null,
    tdee_start_date: null,
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("adaptive-engine", () => {
  it("computes EMA trend weight with alpha=0.1 and carries forward missed weigh-ins", () => {
    const series = computeTrendSeries(
      [
        { date: "2026-01-01", scale_weight_lbs: 180 },
        { date: "2026-01-02", scale_weight_lbs: 182 },
        // 2026-01-03 missed
        { date: "2026-01-04", scale_weight_lbs: 180 },
      ],
      "2026-01-04"
    );

    expect(series).toHaveLength(4);
    expect(series[0]).toEqual({
      date: "2026-01-01",
      scale_weight_lbs: 180,
      trend_weight_lbs: 180,
    });
    expect(series[1].trend_weight_lbs).toBe(180.2);
    expect(series[2].scale_weight_lbs).toBeNull();
    expect(series[2].trend_weight_lbs).toBe(180.2);
    expect(series[3].trend_weight_lbs).toBe(180.2);
  });

  it("never leaks future weigh-ins when asOfDate precedes recorded weights", () => {
    const logs = [
      { date: "2026-06-01", scale_weight_lbs: 185 },
      { date: "2026-06-20", scale_weight_lbs: 178 },
    ];

    // Before any weigh-in
    expect(computeTrendSeries(logs, "2026-05-20")).toEqual([]);
    const beforeState = computeAdaptiveState({
      weightLogs: logs,
      dailyIntake: [],
      settings: makeSettings(),
      asOfDate: "2026-05-20",
    });
    expect(beforeState.latestScaleWeightLbs).toBeNull();
    expect(beforeState.latestTrendWeightLbs).toBeNull();
    expect(beforeState.trendSeries).toEqual([]);

    // Between two weigh-ins
    const midSeries = computeTrendSeries(logs, "2026-06-10");
    expect(midSeries).toHaveLength(10);
    expect(midSeries[midSeries.length - 1].date).toBe("2026-06-10");
    expect(midSeries[midSeries.length - 1].trend_weight_lbs).toBe(185);
  });

  it("uses causal [windowStart..day-1] intake so partial today logs do not bias TDEE", () => {
    const start = "2026-01-01";
    const asOf = addDays(start, 14);
    const weightLogs = Array.from({ length: 15 }, (_, i) => ({
      date: addDays(start, i),
      scale_weight_lbs: 184 - (4 * i) / 14,
    }));

    const completedPriorIntake = Array.from({ length: 14 }, (_, i) => ({
      date: addDays(start, i),
      total_kcal: 2000,
      is_fasting: false,
    }));

    const baseState = computeAdaptiveState({
      weightLogs,
      dailyIntake: completedPriorIntake,
      settings: makeSettings({
        initial_tdee_kcal: 2200,
        current_tdee_kcal: 2200,
        daily_kcal_target: 1700,
        last_checkin_date: addDays(asOf, -8),
      }),
      asOfDate: asOf,
    });

    // Adding an early 250 kcal breakfast ON asOfDate must not alter today's TDEE or rollingAvgIntakeKcal
    const withMorningBreakfast = computeAdaptiveState({
      weightLogs,
      dailyIntake: [
        ...completedPriorIntake,
        { date: asOf, total_kcal: 250, is_fasting: false },
      ],
      settings: makeSettings({
        initial_tdee_kcal: 2200,
        current_tdee_kcal: 2200,
        daily_kcal_target: 1700,
        last_checkin_date: addDays(asOf, -8),
      }),
      asOfDate: asOf,
    });

    expect(baseState.compliance.isCompliant).toBe(true);
    expect(baseState.estimatedTdeeKcal).toBeGreaterThan(2400);
    expect(withMorningBreakfast.estimatedTdeeKcal).toBe(
      baseState.estimatedTdeeKcal
    );
    expect(withMorningBreakfast.rollingAvgIntakeKcal).toBe(2000);
    expect(baseState.checkinProposal.due).toBe(true);
    expect(baseState.checkinProposal.wasCapped).toBe(true);
    expect(baseState.checkinProposal.deltaKcal).toBe(100);
    expect(baseState.checkinProposal.proposedTargetKcal).toBe(1800);
  });

  it("pauses TDEE adaptation when 7-day compliance gate is not met", () => {
    const start = "2026-01-01";
    const asOf = addDays(start, 10);

    const weightLogs = [0, 2, 4, 6, 8, 10].map((i) => ({
      date: addDays(start, i),
      scale_weight_lbs: 180 - i * 0.2,
    }));
    const dailyIntake = [0, 2, 5, 7, 9].map((i) => ({
      date: addDays(start, i),
      total_kcal: 1600,
      is_fasting: false,
    }));

    const result = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings: makeSettings({
        initial_tdee_kcal: 2300,
        current_tdee_kcal: 2300,
      }),
      asOfDate: asOf,
    });

    expect(result.compliance.loggedCalorieDays).toBe(3);
    expect(result.compliance.isCompliant).toBe(false);
    expect(result.estimatedTdeeKcal).toBe(2300);

    // After compliant stretch ends, subsequent non-compliant days hold TDEE frozen
    const compliantThenSparse = Array.from({ length: 15 }, (_, i) => ({
      date: addDays(start, i),
      scale_weight_lbs: 180 - i * 0.15,
    }));
    const intakeThenGap = Array.from({ length: 10 }, (_, i) => ({
      date: addDays(start, i),
      total_kcal: 1900,
      is_fasting: false,
    }));
    const lastCompliantDay = computeAdaptiveState({
      weightLogs: compliantThenSparse,
      dailyIntake: intakeThenGap,
      settings: makeSettings({ initial_tdee_kcal: 2300 }),
      asOfDate: addDays(start, 11),
    });
    const atDay14 = computeAdaptiveState({
      weightLogs: compliantThenSparse,
      dailyIntake: intakeThenGap,
      settings: makeSettings({ initial_tdee_kcal: 2300 }),
      asOfDate: addDays(start, 14),
    });
    expect(lastCompliantDay.compliance.isCompliant).toBe(true);
    expect(atDay14.compliance.isCompliant).toBe(false);
    expect(atDay14.estimatedTdeeKcal).toBe(lastCompliantDay.estimatedTdeeKcal);
  });

  it("anchors replay to tdee_start_date so historical weigh-ins do not skew deltaW", () => {
    const start = "2026-02-01";
    const asOf = addDays(start, 7);
    // An isolated weigh-in 40 days earlier + actual tracking starting 2026-02-01
    const weightLogs = [
      { date: "2025-12-20", scale_weight_lbs: 195 },
      ...Array.from({ length: 8 }, (_, i) => ({
        date: addDays(start, i),
        scale_weight_lbs: 180,
      })),
    ];
    const dailyIntake = Array.from({ length: 7 }, (_, i) => ({
      date: addDays(start, i),
      total_kcal: 2200,
      is_fasting: false,
    }));

    const state = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings: makeSettings({
        initial_tdee_kcal: 2200,
        tdee_start_date: start,
      }),
      asOfDate: asOf,
    });

    // Without tdee_start_date anchoring, 195->180 across 48d would crash rawTdee; with anchoring it stays grounded
    expect(state.estimatedTdeeKcal).toBeGreaterThan(2000);
    expect(state.checkinProposal.minSpanMet).toBe(true);
  });

  it("distinguishes explicit fasting days from unmarked 0-kcal forgotten days", () => {
    const asOf = "2026-01-14";
    const intakeMap = new Map<
      string,
      { total_kcal: number; is_fasting: boolean }
    >([
      ["2026-01-08", { total_kcal: 2000, is_fasting: false }],
      ["2026-01-09", { total_kcal: 2000, is_fasting: false }],
      ["2026-01-10", { total_kcal: 2000, is_fasting: false }],
      ["2026-01-11", { total_kcal: 2000, is_fasting: false }],
      ["2026-01-12", { total_kcal: 0, is_fasting: true }],
      ["2026-01-13", { total_kcal: 0, is_fasting: false }],
    ]);

    const compliance = evaluateCompliance(
      intakeMap,
      new Set(["2026-01-08", "2026-01-10", "2026-01-12"]),
      asOf
    );

    expect(compliance.loggedCalorieDays).toBe(5);
    expect(compliance.weightDays).toBe(3);
    expect(compliance.isCompliant).toBe(true);

    // 14-day completed window [2026-01-01..2026-01-14] for asOfDate 2026-01-15:
    // 12 days @ 2000 + 1 fasting day @ 0 + 1 forgotten day excluded => 12*2000/13
    const weightLogs = Array.from({ length: 15 }, (_, i) => ({
      date: addDays("2026-01-01", i),
      scale_weight_lbs: 180,
    }));
    const dailyIntake = Array.from({ length: 14 }, (_, i) => {
      const d = addDays("2026-01-01", i);
      if (d === "2026-01-12") {
        return { date: d, total_kcal: 0, is_fasting: true };
      }
      if (d === "2026-01-13") {
        return { date: d, total_kcal: 0, is_fasting: false };
      }
      return { date: d, total_kcal: 2000, is_fasting: false };
    });

    const state = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings: makeSettings({ initial_tdee_kcal: 2000 }),
      asOfDate: "2026-01-15",
    });

    expect(state.rollingAvgIntakeKcal).toBe(Math.round((12 * 2000) / 13));
  });

  it("clamps negative check-in adjustment to -100 kcal, respects min_kcal_floor, and handles future check-in dates", () => {
    const start = "2026-01-01";
    const asOf = addDays(start, 10);
    const weightLogs = [];
    const dailyIntake = [];
    for (let i = 0; i <= 10; i++) {
      const d = addDays(start, i);
      weightLogs.push({ date: d, scale_weight_lbs: 170 + i * 0.35 });
      dailyIntake.push({ date: d, total_kcal: 1900, is_fasting: false });
    }

    const result = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings: makeSettings({
        initial_tdee_kcal: 2200,
        current_tdee_kcal: 2200,
        daily_kcal_target: 1700,
        min_kcal_floor: 1650,
        last_checkin_date: addDays(asOf, -7),
      }),
      asOfDate: asOf,
    });

    expect(result.checkinProposal.due).toBe(true);
    expect(result.checkinProposal.proposedTargetKcal).toBe(1650);

    // Future last_checkin_date pushes daysUntilNext > 7 cleanly
    const futureCheckin = computeAdaptiveState({
      weightLogs,
      dailyIntake,
      settings: makeSettings({
        last_checkin_date: addDays(asOf, 3),
      }),
      asOfDate: asOf,
    });
    expect(futureCheckin.checkinProposal.due).toBe(false);
    expect(futureCheckin.checkinProposal.daysUntilNext).toBe(10);
  });

  it("enforces protein floor, essential 20g fat floor, boundary rounding, and NaN safety", () => {
    const macros = computeMacroTargets(2000, 160, 0.6);
    expect(macros.protein_g).toBe(160);
    expect(macros.carbs_g).toBe(204);
    expect(macros.fat_g).toBe(60);

    // Boundary case: 1002 kcal with 205.5g protein must not round protein up to 206 and violate 20g fat
    const boundary = computeMacroTargets(1002, 205.5, 0.5);
    expect(boundary.protein_g).toBe(205);
    expect(boundary.fat_g).toBeGreaterThanOrEqual(20);

    // Very low kcal below 180 honors desired protein when lower than kcal/4
    const micro = computeMacroTargets(100, 10, 0.5);
    expect(micro.protein_g).toBe(10);
    expect(micro.fat_g).toBe(7);

    // High protein target on 800 kcal preserves 20g fat floor
    const lowMacros = computeMacroTargets(800, 220, 0.5);
    expect(lowMacros.fat_g).toBeGreaterThanOrEqual(20);
    expect(lowMacros.carbs_g).toBeGreaterThanOrEqual(0);

    // NaN inputs degrade safely to 0
    const nanSafe = computeMacroTargets(Number.NaN, Number.NaN, Number.NaN);
    expect(nanSafe).toEqual({ kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
  });

  it("normalizes weekly rates by goal_type and estimates Mifflin-St Jeor & unit conversions", () => {
    expect(normalizeWeeklyRate("maintain", -1.5)).toBe(0);
    expect(normalizeWeeklyRate("lose", 1.0)).toBe(-1.0);
    expect(normalizeWeeklyRate("gain", -0.5)).toBe(0.5);
    expect(computeManualDailyTarget(2200, -1.0, 1400)).toBe(1700);
    expect(computeManualDailyTarget(1500, -1.5, 1200)).toBe(1200);

    const maleTdee = estimateMifflinStJeorTdee({
      sex: "male",
      ageYears: 30,
      heightCm: 178,
      weightLbs: 180,
      activityMultiplier: 1.55,
    });
    const femaleTdee = estimateMifflinStJeorTdee({
      sex: "female",
      ageYears: 30,
      heightCm: 165,
      weightLbs: 140,
      activityMultiplier: 1.375,
    });
    expect(maleTdee).toBeGreaterThan(femaleTdee);
    expect(lbsToKg(kgToLbs(80))).toBe(80);
  });
});
