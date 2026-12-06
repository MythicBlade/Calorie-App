import { addDays, dateRange, daysBetween } from "./date";
import { clamp, round1 } from "./nutrition";
import type {
  AdaptiveEngineResult,
  ComplianceStatus,
  MacroTargets,
  TrendPoint,
  UserSettings,
} from "./types";

export { round1 };

export const EMA_ALPHA = 0.1;
export const TDEE_SMOOTHING_NEW_WEIGHT = 0.2;
export const TDEE_WINDOW_DAYS = 14;
export const MIN_WINDOW_SPAN_DAYS = 7;
export const KCAL_PER_LB = 3500;
export const WEEKLY_MAX_TARGET_DELTA_KCAL = 100;
export const REQUIRED_FOOD_DAYS_IN_7 = 5;
export const REQUIRED_WEIGHT_DAYS_IN_7 = 3;
export const MIN_TDEE_KCAL = 800;
export const MAX_TDEE_KCAL = 6500;
export const MIN_ESSENTIAL_FAT_G = 20;

export interface WeightSample {
  date: string;
  scale_weight_lbs: number;
}

export interface DailyIntakeSample {
  date: string;
  total_kcal: number;
  is_fasting: boolean;
}

export function lbsToKg(lbs: number): number {
  return round1(lbs * 0.45359237);
}

export function kgToLbs(kg: number): number {
  return round1(kg / 0.45359237);
}

interface ExactTrendData {
  firstWeightDate: string | null;
  dates: string[];
  scaleByDate: Map<string, number>;
  trendByDate: Map<string, number>;
  scaleDates: Set<string>;
}

function buildExactTrendData(
  weightLogs: WeightSample[],
  asOfDate?: string
): ExactTrendData {
  const scaleByDate = new Map<string, number>();
  for (const w of weightLogs) {
    if (asOfDate && daysBetween(w.date, asOfDate) < 0) continue;
    scaleByDate.set(w.date, w.scale_weight_lbs);
  }

  const sortedDates = Array.from(scaleByDate.keys()).sort();
  if (sortedDates.length === 0) {
    return {
      firstWeightDate: null,
      dates: [],
      scaleByDate,
      trendByDate: new Map(),
      scaleDates: new Set(),
    };
  }

  const firstWeightDate = sortedDates[0];
  const lastLogDate = sortedDates[sortedDates.length - 1];
  const endDate = asOfDate ?? lastLogDate;

  const dates = dateRange(firstWeightDate, endDate);
  const trendByDate = new Map<string, number>();
  let prevTrend: number | null = null;

  for (const d of dates) {
    const scale = scaleByDate.get(d);
    if (prevTrend === null) {
      prevTrend = scale!;
    } else if (scale !== undefined) {
      prevTrend = EMA_ALPHA * scale + (1 - EMA_ALPHA) * prevTrend;
    }
    trendByDate.set(d, prevTrend);
  }

  return {
    firstWeightDate,
    dates,
    scaleByDate,
    trendByDate,
    scaleDates: new Set(sortedDates),
  };
}

export function computeTrendSeries(
  weightLogs: WeightSample[],
  asOfDate?: string
): TrendPoint[] {
  const exact = buildExactTrendData(weightLogs, asOfDate);
  return exact.dates.map((date) => {
    const scale = exact.scaleByDate.get(date);
    const trend = exact.trendByDate.get(date)!;
    return {
      date,
      scale_weight_lbs: scale !== undefined ? round1(scale) : null,
      trend_weight_lbs: round1(trend),
    };
  });
}

export function evaluateCompliance(
  intakeByDate: Map<string, { total_kcal: number; is_fasting: boolean }>,
  weightDateSet: Set<string>,
  asOfDate: string
): ComplianceStatus {
  const windowStart = addDays(asOfDate, -6);
  const days = dateRange(windowStart, asOfDate);

  let loggedCalorieDays = 0;
  let weightDays = 0;

  for (const d of days) {
    const intake = intakeByDate.get(d);
    if (intake && (intake.total_kcal > 0 || intake.is_fasting)) {
      loggedCalorieDays += 1;
    }
    if (weightDateSet.has(d)) {
      weightDays += 1;
    }
  }

  return {
    loggedCalorieDays,
    requiredCalorieDays: REQUIRED_FOOD_DAYS_IN_7,
    weightDays,
    requiredWeightDays: REQUIRED_WEIGHT_DAYS_IN_7,
    isCompliant:
      loggedCalorieDays >= REQUIRED_FOOD_DAYS_IN_7 &&
      weightDays >= REQUIRED_WEIGHT_DAYS_IN_7,
  };
}

export function computeMacroTargets(
  dailyKcal: number,
  proteinTargetG: number,
  carbFatRatio: number
): MacroTargets {
  const kcal = Number.isFinite(dailyKcal) ? Math.max(0, Math.round(dailyKcal)) : 0;
  const desiredProtein = Number.isFinite(proteinTargetG)
    ? Math.max(0, Math.round(proteinTargetG))
    : 0;
  const ratio = clamp(carbFatRatio, 0.1, 0.9);

  if (kcal < MIN_ESSENTIAL_FAT_G * 9) {
    const effectiveProtein = Math.min(desiredProtein, Math.floor(kcal / 4));
    const remainingKcal = Math.max(0, kcal - effectiveProtein * 4);
    return {
      kcal,
      protein_g: effectiveProtein,
      carbs_g: 0,
      fat_g: Math.max(0, Math.round(remainingKcal / 9)),
    };
  }

  const maxSafeProtein = Math.max(
    0,
    Math.floor((kcal - MIN_ESSENTIAL_FAT_G * 9) / 4)
  );
  const effectiveProtein = Math.min(desiredProtein, maxSafeProtein);

  const remainingKcal = Math.max(0, kcal - effectiveProtein * 4);
  const minFatKcal = Math.min(remainingKcal, MIN_ESSENTIAL_FAT_G * 9);
  const fatKcal = Math.max(minFatKcal, remainingKcal * (1 - ratio));
  const carbKcal = Math.max(0, remainingKcal - fatKcal);

  return {
    kcal,
    protein_g: effectiveProtein,
    carbs_g: Math.max(0, Math.round(carbKcal / 4)),
    fat_g: Math.max(0, Math.round(fatKcal / 9)),
  };
}

export function estimateMifflinStJeorTdee(params: {
  sex: "male" | "female";
  ageYears: number;
  heightCm: number;
  weightLbs: number;
  activityMultiplier: number;
}): number {
  const weightKg = params.weightLbs * 0.45359237;
  const base =
    10 * weightKg +
    6.25 * params.heightCm -
    5 * params.ageYears +
    (params.sex === "male" ? 5 : -161);
  return Math.round(
    clamp(base * params.activityMultiplier, MIN_TDEE_KCAL, MAX_TDEE_KCAL)
  );
}

export function normalizeWeeklyRate(
  goalType: UserSettings["goal_type"],
  weeklyRateLbs: number
): number {
  if (!Number.isFinite(weeklyRateLbs) || goalType === "maintain") return 0;
  if (goalType === "lose") return -Math.abs(weeklyRateLbs);
  return Math.abs(weeklyRateLbs);
}

export function computeManualDailyTarget(
  tdeeKcal: number,
  weeklyRateLbs: number,
  minFloorKcal = 1200
): number {
  return Math.max(minFloorKcal, Math.round(tdeeKcal + weeklyRateLbs * 500));
}

export function computeAdaptiveState(input: {
  weightLogs: WeightSample[];
  dailyIntake: DailyIntakeSample[];
  settings: UserSettings;
  asOfDate: string;
}): AdaptiveEngineResult {
  const { weightLogs, dailyIntake, settings, asOfDate } = input;

  const intakeByDate = new Map<string, { total_kcal: number; is_fasting: boolean }>();
  for (const row of dailyIntake) {
    if (daysBetween(row.date, asOfDate) < 0) continue;
    intakeByDate.set(row.date, {
      total_kcal: row.total_kcal,
      is_fasting: row.is_fasting,
    });
  }

  const exact = buildExactTrendData(weightLogs, asOfDate);
  const { firstWeightDate, dates, scaleByDate, trendByDate, scaleDates } = exact;

  const trendSeries: TrendPoint[] = dates.map((date) => {
    const scale = scaleByDate.get(date);
    return {
      date,
      scale_weight_lbs: scale !== undefined ? round1(scale) : null,
      trend_weight_lbs: round1(trendByDate.get(date)!),
    };
  });

  const compliance = evaluateCompliance(intakeByDate, scaleDates, asOfDate);

  // Determine earliest activity date <= asOfDate
  const activityDates: string[] = [];
  for (const d of scaleDates) activityDates.push(d);
  for (const [d, entry] of intakeByDate.entries()) {
    if (entry.total_kcal > 0 || entry.is_fasting) activityDates.push(d);
  }
  activityDates.sort();
  const earliestActivityDate = activityDates.length > 0 ? activityDates[0] : null;

  // Respect tdee_start_date when anchoring replay start so pre-tracking weights don't skew deltaW
  let effectiveStart = firstWeightDate;
  if (
    firstWeightDate &&
    settings.tdee_start_date &&
    daysBetween(firstWeightDate, settings.tdee_start_date) > 0 &&
    daysBetween(settings.tdee_start_date, asOfDate) >= 0
  ) {
    effectiveStart = settings.tdee_start_date;
  }

  let runningTdee =
    settings.initial_tdee_kcal || settings.current_tdee_kcal || 2200;
  let latestRawTdee: number | null = null;
  let latestRollingAvgIntake: number | null = null;
  let latestRollingDeltaLbs: number | null = null;
  let latestWindowSpanDays = 0;

  const spanFromEffectiveStart = effectiveStart
    ? daysBetween(effectiveStart, asOfDate)
    : 0;
  const minSpanMet = effectiveStart !== null && spanFromEffectiveStart >= MIN_WINDOW_SPAN_DAYS;

  if (effectiveStart && minSpanMet) {
    const startReplay = addDays(effectiveStart, MIN_WINDOW_SPAN_DAYS);
    const replayDays = dateRange(startReplay, asOfDate);

    for (const day of replayDays) {
      const candidateStart = addDays(day, -TDEE_WINDOW_DAYS);
      const windowStart =
        daysBetween(effectiveStart, candidateStart) < 0
          ? effectiveStart
          : candidateStart;
      const spanDays = daysBetween(windowStart, day);
      if (spanDays < MIN_WINDOW_SPAN_DAYS) continue;

      const dayCompliance = evaluateCompliance(intakeByDate, scaleDates, day);

      // Causal intake window: completed prior days [windowStart .. day - 1]
      const intakeWindowDates = dateRange(windowStart, addDays(day, -1));
      let intakeSum = 0;
      let validIntakeDays = 0;
      for (const idate of intakeWindowDates) {
        const entry = intakeByDate.get(idate);
        if (!entry) continue;
        if (entry.total_kcal > 0) {
          intakeSum += entry.total_kcal;
          validIntakeDays += 1;
        } else if (entry.is_fasting) {
          validIntakeDays += 1;
        }
      }

      const requiredWindowIntakeDays = Math.ceil(
        (spanDays * REQUIRED_FOOD_DAYS_IN_7) / 7
      );
      const startTrend = trendByDate.get(windowStart);
      const endTrend = trendByDate.get(day);

      if (
        dayCompliance.isCompliant &&
        validIntakeDays >= requiredWindowIntakeDays &&
        startTrend !== undefined &&
        endTrend !== undefined
      ) {
        const avgIntake = intakeSum / validIntakeDays;
        const deltaWeight = endTrend - startTrend;
        const rawTdee = clamp(
          avgIntake - (deltaWeight * KCAL_PER_LB) / spanDays,
          MIN_TDEE_KCAL,
          MAX_TDEE_KCAL
        );

        runningTdee =
          (1 - TDEE_SMOOTHING_NEW_WEIGHT) * runningTdee +
          TDEE_SMOOTHING_NEW_WEIGHT * rawTdee;

        if (day === asOfDate) {
          latestRawTdee = Math.round(rawTdee);
          latestRollingAvgIntake = Math.round(avgIntake);
          latestRollingDeltaLbs = round1(deltaWeight);
          latestWindowSpanDays = spanDays;
        }
      } else if (
        day === asOfDate &&
        startTrend !== undefined &&
        endTrend !== undefined
      ) {
        if (validIntakeDays > 0) {
          latestRollingAvgIntake = Math.round(intakeSum / validIntakeDays);
        }
        latestRollingDeltaLbs = round1(endTrend - startTrend);
        latestWindowSpanDays = spanDays;
      }
    }
  }

  const estimatedTdeeKcal = Math.round(runningTdee);

  // Weekly Check-In cadence calculation (every 7 days)
  const anchorDate =
    settings.last_checkin_date || settings.tdee_start_date || earliestActivityDate;
  const rawDaysSince =
    anchorDate !== null ? daysBetween(anchorDate, asOfDate) : null;
  const daysSinceCheckin =
    rawDaysSince !== null ? Math.max(0, rawDaysSince) : null;
  const intervalReached = rawDaysSince !== null && rawDaysSince >= 7;

  const daysUntilInterval =
    rawDaysSince === null ? 7 : Math.max(0, 7 - rawDaysSince);
  const daysUntilSpan =
    effectiveStart !== null
      ? Math.max(0, MIN_WINDOW_SPAN_DAYS - spanFromEffectiveStart)
      : MIN_WINDOW_SPAN_DAYS;
  const daysUntilNext = Math.max(daysUntilInterval, daysUntilSpan);

  const effectiveRate = normalizeWeeklyRate(
    settings.goal_type,
    settings.weekly_rate_lbs
  );
  const previousTargetKcal = Math.round(settings.daily_kcal_target);
  const uncappedTargetKcal = Math.max(
    settings.min_kcal_floor,
    Math.round(estimatedTdeeKcal + effectiveRate * 500)
  );

  const rawDelta = uncappedTargetKcal - previousTargetKcal;
  const clampedDelta = clamp(
    rawDelta,
    -WEEKLY_MAX_TARGET_DELTA_KCAL,
    WEEKLY_MAX_TARGET_DELTA_KCAL
  );
  const proposedTargetKcal = Math.max(
    settings.min_kcal_floor,
    Math.round(previousTargetKcal + clampedDelta)
  );
  const deltaKcal = proposedTargetKcal - previousTargetKcal;
  const wasCapped = proposedTargetKcal !== uncappedTargetKcal;

  const eligible = compliance.isCompliant && minSpanMet;
  const due = intervalReached && eligible;

  const proposedMacros = computeMacroTargets(
    proposedTargetKcal,
    settings.protein_target_g,
    settings.carb_fat_ratio
  );

  const latestPoint =
    trendSeries.length > 0 ? trendSeries[trendSeries.length - 1] : null;
  const latestScalePoint = [...trendSeries]
    .reverse()
    .find((p) => p.scale_weight_lbs !== null);

  return {
    asOfDate,
    estimatedTdeeKcal,
    latestRawTdeeKcal: latestRawTdee,
    latestScaleWeightLbs: latestScalePoint?.scale_weight_lbs ?? null,
    latestTrendWeightLbs: latestPoint?.trend_weight_lbs ?? null,
    rollingAvgIntakeKcal: latestRollingAvgIntake,
    rollingTrendDeltaLbs: latestRollingDeltaLbs,
    rollingWindowDays: latestWindowSpanDays,
    compliance,
    trendSeries,
    checkinProposal: {
      due,
      eligible,
      minSpanMet,
      daysSinceCheckin,
      daysUntilNext,
      compliance,
      previousTargetKcal,
      uncappedTargetKcal,
      proposedTargetKcal,
      deltaKcal,
      wasCapped,
      estimatedTdeeKcal,
      proposedMacros,
    },
  };
}
