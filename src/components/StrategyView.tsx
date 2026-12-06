"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  Flame,
  Loader2,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  computeMacroTargets,
  computeManualDailyTarget,
  kgToLbs,
  lbsToKg,
  normalizeWeeklyRate,
} from "@/lib/adaptive-engine";
import {
  apiFetch,
  seedDemoDataClient,
  UnauthorizedError,
} from "@/lib/api-client";
import { getLocalToday } from "@/lib/date";
import { clearLocalCache } from "@/lib/local-cache";
import type {
  AdaptiveEngineResult,
  GoalType,
  UserSettings,
  WeightLogRecord,
  WeightUnit,
} from "@/lib/types";
import { useAppContext } from "./AppContext";
import { WeightChart } from "./WeightChart";

interface StrategyPayload {
  trendSeries: AdaptiveEngineResult["trendSeries"];
  weightLogs: WeightLogRecord[];
  adaptiveState: AdaptiveEngineResult;
  settings: UserSettings;
  apiStatus: {
    geminiConfigured: boolean;
    usdaConfigured: boolean;
  };
}

export function StrategyView() {
  const {
    today,
    dataVersion,
    notifyDataChanged,
    setPasscodeLocked,
    setIsOnboardingOpen,
  } = useAppContext();

  const [data, setData] = useState<StrategyPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Weigh-in form
  const [weighDate, setWeighDate] = useState("");
  const [weighValue, setWeighValue] = useState("");
  const [savingWeight, setSavingWeight] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  // Check-in action
  const [checkingIn, setCheckingIn] = useState(false);

  // Goal & macro settings form
  const [goalType, setGoalType] = useState<GoalType>("maintain");
  const [weeklyRate, setWeeklyRate] = useState("0");
  const [goalWeight, setGoalWeight] = useState("");
  const [proteinTarget, setProteinTarget] = useState("150");
  const [carbRatio, setCarbRatio] = useState("55");
  const [weightUnit, setWeightUnit] = useState<WeightUnit>("lbs");
  const [savingSettings, setSavingSettings] = useState(false);

  // Track last synced unit + settings timestamp so food logs don't overwrite unsaved form edits
  const lastSyncedUnitRef = useRef<WeightUnit | null>(null);
  const lastSettingsUpdatedAtRef = useRef<string | null>(null);
  const weighDirtyRef = useRef(false);

  // Demo / Reset controls
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    void dataVersion;
    void retryNonce;
    if (!today) return;
    let cancelled = false;

    async function fetchStrategy() {
      try {
        const json = await apiFetch<StrategyPayload>(
          `/api/strategy?asOf=${encodeURIComponent(today!)}`,
          { cache: "no-store" },
          {
            onUnauthorized: () => setPasscodeLocked(true),
            fallbackError: "Failed to load strategy.",
          }
        );
        if (cancelled) return;
        setError(null);
        setData(json);

        const s = json.settings;
        const u = s.weight_unit;
        const unitChanged =
          lastSyncedUnitRef.current !== null && lastSyncedUnitRef.current !== u;
        const settingsChanged =
          lastSettingsUpdatedAtRef.current !== s.updated_at;

        if (settingsChanged) {
          lastSettingsUpdatedAtRef.current = s.updated_at;
          setGoalType(s.goal_type);
          setWeeklyRate(String(s.weekly_rate_lbs));
          setWeightUnit(u);
          setProteinTarget(String(Math.round(s.protein_target_g)));
          setCarbRatio(String(Math.round(s.carb_fat_ratio * 100)));
          setGoalWeight(
            s.goal_weight_lbs !== null
              ? String(
                  u === "kg" ? lbsToKg(s.goal_weight_lbs) : s.goal_weight_lbs
                )
              : ""
          );
        }

        setWeighDate((prev) => prev || today!);

        const latestLbs = json.adaptiveState.latestScaleWeightLbs;
        if (latestLbs === null) {
          if (!weighDirtyRef.current || unitChanged) {
            setWeighValue("");
          }
        } else {
          const latestDisplay = u === "kg" ? lbsToKg(latestLbs) : latestLbs;
          if (!weighDirtyRef.current || unitChanged) {
            setWeighValue(String(latestDisplay));
            weighDirtyRef.current = false;
          }
        }
        lastSyncedUnitRef.current = u;
      } catch (err) {
        if (!cancelled && !(err instanceof UnauthorizedError)) {
          setError(
            err instanceof Error ? err.message : "Could not load strategy."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void fetchStrategy();
    return () => {
      cancelled = true;
    };
  }, [today, dataVersion, retryNonce, setPasscodeLocked]);

  const handleSaveWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const val = Number(weighValue);
    if (!Number.isFinite(val) || val <= 0) {
      setError("Enter a valid positive weight.");
      return;
    }

    setSavingWeight(true);
    setError(null);
    setStatusNotice(null);
    try {
      await apiFetch(
        "/api/weights",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: weighDate || today || getLocalToday(),
            scale_weight: val,
            unit: data.settings.weight_unit,
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Failed to save weigh-in.",
        }
      );
      weighDirtyRef.current = false;
      setStatusNotice("Weigh-in saved and EMA trend recalculated.");
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(
          err instanceof Error ? err.message : "Could not save weigh-in."
        );
      }
    } finally {
      setSavingWeight(false);
    }
  };

  const handleDeleteWeight = async (date: string) => {
    setError(null);
    try {
      await apiFetch(
        `/api/weights/${encodeURIComponent(date)}`,
        { method: "DELETE" },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not delete weigh-in.",
        }
      );
      weighDirtyRef.current = false;
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Delete failed.");
      }
    }
  };

  const handleCheckinDecision = async (action: "accept" | "dismiss") => {
    if (!today) return;
    setCheckingIn(true);
    setError(null);
    setStatusNotice(null);
    try {
      await apiFetch(
        "/api/checkin",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, asOf: today }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Check-in update failed.",
        }
      );
      setStatusNotice(
        action === "accept"
          ? "Weekly check-in approved — daily calorie target updated."
          : "Weekly check-in dismissed — kept current calorie target."
      );
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Check-in failed.");
      }
    } finally {
      setCheckingIn(false);
    }
  };

  const handleUnitChange = (nextUnit: WeightUnit) => {
    if (nextUnit === weightUnit) return;
    const conv = nextUnit === "kg" ? lbsToKg : kgToLbs;
    if (
      goalWeight.trim() &&
      Number.isFinite(Number(goalWeight)) &&
      Number(goalWeight) > 0
    ) {
      setGoalWeight(String(conv(Number(goalWeight))));
    }
    setWeightUnit(nextUnit);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setError(null);
    setStatusNotice(null);
    try {
      const parsedGoalWeightLbs = goalWeight.trim()
        ? weightUnit === "kg"
          ? kgToLbs(Number(goalWeight))
          : Number(goalWeight)
        : null;

      const normalizedRate = normalizeWeeklyRate(
        goalType,
        Number(weeklyRate) || 0
      );

      await apiFetch(
        "/api/settings",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            onboarding_completed: true,
            goal_type: goalType,
            weekly_rate_lbs: normalizedRate,
            goal_weight_lbs: parsedGoalWeightLbs,
            protein_target_g: Math.max(30, Number(proteinTarget) || 150),
            carb_fat_ratio: Math.min(
              0.9,
              Math.max(0.1, (Number(carbRatio) || 55) / 100)
            ),
            weight_unit: weightUnit,
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Failed to update settings.",
        }
      );
      setStatusNotice("Goal & macro targets updated.");
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Update failed.");
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleLoadDemo = async () => {
    setSeedingDemo(true);
    setError(null);
    setStatusNotice(null);
    try {
      await seedDemoDataClient(today || getLocalToday(), () =>
        setPasscodeLocked(true)
      );
      weighDirtyRef.current = false;
      setStatusNotice("Loaded 21-day adaptive tracking demo.");
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Demo load failed.");
      }
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleResetAll = async () => {
    setResetting(true);
    setError(null);
    try {
      await apiFetch(
        "/api/demo",
        { method: "DELETE" },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Reset failed.",
        }
      );
      await clearLocalCache().catch(() => {});
      setConfirmReset(false);
      weighDirtyRef.current = false;
      setWeighValue("");
      notifyDataChanged();
      setIsOnboardingOpen(true);
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Reset failed.");
      }
    } finally {
      setResetting(false);
    }
  };

  if (!today || (loading && !data)) {
    return (
      <div className="card" style={{ padding: "36px 20px", textAlign: "center" }}>
        <Loader2
          size={22}
          className="spinner"
          style={{ color: "var(--primary)" }}
        />
        <div className="muted-text" style={{ marginTop: 10 }}>
          Calculating expenditure and trend weight...
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div
        className="card field"
        style={{ gap: 12, textAlign: "center", padding: "28px 18px" }}
      >
        <div className="alert-box alert-danger" role="alert">
          {error || "Could not load strategy data."}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setLoading(true);
            setRetryNonce((n) => n + 1);
          }}
        >
          <RefreshCw size={16} /> Retry
        </button>
      </div>
    );
  }

  const unit = data.settings.weight_unit;
  const formatWeight = (lbs: number | null) => {
    if (lbs === null) return "—";
    const v = unit === "kg" ? lbsToKg(lbs) : lbs;
    return `${v} ${unit}`;
  };

  const proposal = data.adaptiveState.checkinProposal;
  const compliance = data.adaptiveState.compliance;
  const previewTargets = computeMacroTargets(
    computeManualDailyTarget(
      data.settings.current_tdee_kcal,
      normalizeWeeklyRate(goalType, Number(weeklyRate) || 0),
      data.settings.min_kcal_floor
    ),
    Math.max(30, Number(proteinTarget) || data.settings.protein_target_g),
    Math.min(0.9, Math.max(0.1, (Number(carbRatio) || 55) / 100))
  );

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Weight &amp; Strategy</h1>
          <div className="subtle-text">
            Adaptive TDEE loop with 10-day EMA trend smoothing
          </div>
        </div>
        <span className="pill pill-primary tabular">
          Target: {data.settings.daily_kcal_target.toLocaleString()} kcal
        </span>
      </div>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          {error}
        </div>
      )}

      {statusNotice && (
        <div className="alert-box alert-info" role="status">
          {statusNotice}
        </div>
      )}

      {proposal.due ? (
        <section
          id="weekly-checkin-banner"
          className="checkin-banner"
          aria-label="Weekly adaptive check-in"
        >
          <div className="row-between">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Flame size={19} style={{ color: "var(--primary)" }} />
              <h2 className="section-title">Weekly Check-In Due</h2>
            </div>
            <span className="pill pill-primary mono">
              {proposal.deltaKcal >= 0
                ? `+${proposal.deltaKcal}`
                : proposal.deltaKcal}{" "}
              kcal/day
            </span>
          </div>

          <div className="muted-text">
            Based on {data.adaptiveState.rollingWindowDays || 14} days of intake
            and trend weight, your estimated expenditure is{" "}
            <strong className="mono">
              {proposal.estimatedTdeeKcal.toLocaleString()} kcal/day
            </strong>
            .
            {proposal.wasCapped &&
              " Weekly change is clamped to ±100 kcal to prevent water-shift overcorrection."}
          </div>

          <div className="grid-2">
            <div className="stat-tile">
              <span className="subtle-text">Current Target</span>
              <span className="stat-value mono">
                {proposal.previousTargetKcal.toLocaleString()} kcal
              </span>
            </div>
            <div
              className="stat-tile"
              style={{ background: "var(--primary-soft)" }}
            >
              <span className="subtle-text" style={{ color: "var(--primary)" }}>
                Proposed Target
              </span>
              <span
                id="proposed-target-kcal"
                className="stat-value mono"
                style={{ color: "var(--primary)" }}
              >
                {proposal.proposedTargetKcal.toLocaleString()} kcal
              </span>
            </div>
          </div>

          <div className="subtle-text mono">
            Proposed macros: {proposal.proposedMacros.protein_g}g P ·{" "}
            {proposal.proposedMacros.carbs_g}g C ·{" "}
            {proposal.proposedMacros.fat_g}g F
          </div>

          <div className="row-between" style={{ gap: 10 }}>
            <button
              id="checkin-dismiss-btn"
              type="button"
              className="btn"
              disabled={checkingIn}
              onClick={() => void handleCheckinDecision("dismiss")}
            >
              Keep Current
            </button>
            <button
              id="checkin-accept-btn"
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={checkingIn}
              onClick={() => void handleCheckinDecision("accept")}
            >
              {checkingIn ? (
                <Loader2 size={16} className="spinner" />
              ) : (
                <>
                  <Check size={16} /> Approve Adjustment
                </>
              )}
            </button>
          </div>
        </section>
      ) : (
        <div className="card card-compact row-between">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ShieldCheck
              size={18}
              style={{ color: "var(--primary)", flexShrink: 0 }}
            />
            <div>
              <div style={{ fontWeight: 600, fontSize: "0.88rem" }}>
                {proposal.daysUntilNext > 0
                  ? `Next check-in in ${proposal.daysUntilNext} day${proposal.daysUntilNext === 1 ? "" : "s"}`
                  : "Check-in waiting for 7-day compliance"}
              </div>
              <div className="subtle-text">
                {!proposal.minSpanMet
                  ? "Requires at least 7 days of tracking history before adapting."
                  : compliance.isCompliant
                    ? "7-day compliance gate satisfied (≥5 food days, ≥3 weigh-ins)."
                    : "Requires ≥5 logged food days and ≥3 weigh-ins over the past 7 days."}
              </div>
            </div>
          </div>
        </div>
      )}

      <section
        className="card field"
        style={{ gap: 12 }}
        aria-label="Scale weigh-in logger"
      >
        <div className="row-between">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Scale size={18} style={{ color: "var(--protein)" }} />
            <h2 className="section-title">Log Scale Weight</h2>
          </div>
          {data.weightLogs.length > 0 && (
            <button
              type="button"
              aria-expanded={showHistory}
              className="btn btn-sm"
              onClick={() => setShowHistory((v) => !v)}
            >
              {showHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              History ({data.weightLogs.length})
            </button>
          )}
        </div>

        <form onSubmit={handleSaveWeight} className="weighin-grid">
          <input
            id="weighin-date-input"
            className="input mono"
            type="date"
            value={weighDate}
            onChange={(e) => setWeighDate(e.target.value)}
            aria-label="Weigh-in date"
          />
          <input
            id="weighin-value-input"
            className="input mono"
            type="number"
            step="any"
            min="20"
            max="1000"
            placeholder={unit}
            value={weighValue}
            onChange={(e) => {
              weighDirtyRef.current = true;
              setWeighValue(e.target.value);
            }}
            aria-label={`Weight in ${unit}`}
          />
          <button
            id="weighin-save-btn"
            type="submit"
            className="btn btn-primary weighin-save-btn"
            disabled={savingWeight}
          >
            {savingWeight ? "Saving..." : "Save"}
          </button>
        </form>

        {showHistory && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 6,
              maxHeight: 220,
              overflowY: "auto",
            }}
          >
            {[...data.weightLogs].reverse().map((w) => (
              <div
                key={w.date}
                className="row-between"
                style={{
                  padding: "6px 10px",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--surface-muted)",
                  fontSize: "0.84rem",
                }}
              >
                <span className="mono">{w.date}</span>
                <div className="row-wrap tabular" style={{ gap: 12 }}>
                  <span>Scale: {formatWeight(w.scale_weight_lbs)}</span>
                  <span className="subtle-text">
                    Trend: {formatWeight(w.trend_weight_lbs)}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 28, height: 28 }}
                    onClick={() => void handleDeleteWeight(w.date)}
                    aria-label={`Delete weigh-in ${w.date}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section
        className="card field"
        style={{ gap: 12 }}
        aria-label="Adaptive expenditure summary"
      >
        <div className="row-between">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Activity size={18} style={{ color: "var(--primary)" }} />
            <h2 className="section-title">Expenditure Engine</h2>
          </div>
          <span
            className={`pill ${
              compliance.isCompliant ? "pill-primary" : "pill-warning"
            }`}
          >
            {compliance.isCompliant ? "Adapting" : "Paused (< compliance)"}
          </span>
        </div>

        <div className="grid-2">
          <div className="stat-tile">
            <span className="subtle-text">Estimated TDEE</span>
            <span id="strategy-tdee-readout" className="stat-value mono">
              {data.adaptiveState.estimatedTdeeKcal.toLocaleString()} kcal
            </span>
          </div>
          <div className="stat-tile">
            <span className="subtle-text">Current Trend Weight</span>
            <span className="stat-value mono">
              {formatWeight(data.adaptiveState.latestTrendWeightLbs)}
            </span>
          </div>
        </div>

        <div className="grid-2">
          <div className="stat-tile">
            <span className="subtle-text">
              14-Day Avg Intake ({data.adaptiveState.rollingWindowDays || 0}d
              window)
            </span>
            <span className="mono" style={{ fontWeight: 700, fontSize: "1rem" }}>
              {data.adaptiveState.rollingAvgIntakeKcal !== null
                ? `${data.adaptiveState.rollingAvgIntakeKcal.toLocaleString()} kcal/d`
                : "—"}
            </span>
          </div>
          <div className="stat-tile">
            <span className="subtle-text">7-Day Compliance</span>
            <span
              className="mono"
              style={{ fontWeight: 700, fontSize: "0.92rem" }}
            >
              {compliance.loggedCalorieDays}/5 Food · {compliance.weightDays}/3
              Weigh-ins
            </span>
          </div>
        </div>
      </section>

      <WeightChart
        points={data.trendSeries}
        unit={unit}
        goalWeightLbs={data.settings.goal_weight_lbs}
      />

      <section
        className="card field"
        style={{ gap: 12 }}
        aria-label="Goal and macro settings"
      >
        <h2 className="section-title">Goal &amp; Macro Split</h2>
        <form onSubmit={handleSaveSettings} className="field" style={{ gap: 12 }}>
          <div className="grid-2">
            <div className="field">
              <label className="field-label" htmlFor="set-goal-type">
                Goal Mode
              </label>
              <select
                id="set-goal-type"
                className="select"
                value={goalType}
                onChange={(e) => {
                  const g = e.target.value as GoalType;
                  setGoalType(g);
                  if (g === "maintain") setWeeklyRate("0");
                  if (g === "lose") {
                    setWeeklyRate(
                      Number(weeklyRate) > 0 || Number(weeklyRate) === 0
                        ? "-1.0"
                        : String(-Math.abs(Number(weeklyRate)))
                    );
                  }
                  if (g === "gain") {
                    setWeeklyRate(
                      Number(weeklyRate) <= 0
                        ? "0.5"
                        : String(Math.abs(Number(weeklyRate)))
                    );
                  }
                }}
              >
                <option value="lose">Lose Weight</option>
                <option value="maintain">Maintain</option>
                <option value="gain">Gain Weight</option>
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="set-weekly-rate">
                Weekly Rate (lbs/wk)
              </label>
              <input
                id="set-weekly-rate"
                className="input mono"
                type="number"
                step="0.25"
                min={goalType === "gain" ? "0" : "-2.5"}
                max={goalType === "lose" ? "0" : "1.5"}
                disabled={goalType === "maintain"}
                value={goalType === "maintain" ? "0" : weeklyRate}
                onChange={(e) => setWeeklyRate(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-3">
            <div className="field">
              <label className="field-label" htmlFor="set-unit">
                Unit
              </label>
              <select
                id="set-unit"
                className="select"
                value={weightUnit}
                onChange={(e) =>
                  handleUnitChange(e.target.value as WeightUnit)
                }
              >
                <option value="lbs">lbs</option>
                <option value="kg">kg</option>
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="set-goal-weight">
                Goal ({weightUnit})
              </label>
              <input
                id="set-goal-weight"
                className="input mono"
                type="number"
                min="20"
                max="1000"
                step="any"
                placeholder="Optional"
                value={goalWeight}
                onChange={(e) => setGoalWeight(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="set-protein">
                Protein (g)
              </label>
              <input
                id="set-protein"
                className="input mono"
                type="number"
                min="30"
                max="500"
                step="1"
                value={proteinTarget}
                onChange={(e) => setProteinTarget(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <div className="row-between">
              <label className="field-label" htmlFor="set-carb-ratio">
                Remaining Calories Split (Carbs / Fat)
              </label>
              <span className="mono subtle-text">
                {carbRatio}% Carbs / {100 - Number(carbRatio)}% Fat
              </span>
            </div>
            <input
              id="set-carb-ratio"
              type="range"
              min="15"
              max="85"
              step="5"
              value={carbRatio}
              onChange={(e) => setCarbRatio(e.target.value)}
            />
            <div className="subtle-text mono">
              Resulting daily target: {previewTargets.kcal} kcal ·{" "}
              {previewTargets.protein_g}P / {previewTargets.carbs_g}C /{" "}
              {previewTargets.fat_g}F
            </div>
          </div>

          <button
            id="save-settings-btn"
            type="submit"
            className="btn btn-primary"
            disabled={savingSettings}
          >
            {savingSettings ? "Updating..." : "Save Strategy Settings"}
          </button>
        </form>
      </section>

      <section
        className="card field"
        style={{ gap: 12 }}
        aria-label="Data and API status"
      >
        <h2 className="section-title">System &amp; Demo Data</h2>
        <div className="row-wrap" style={{ gap: 8 }}>
          <span
            className={`pill ${
              data.apiStatus.geminiConfigured ? "pill-primary" : "pill-warning"
            }`}
          >
            Gemini AI:{" "}
            {data.apiStatus.geminiConfigured ? "Configured" : "Not configured"}
          </span>
          <span
            className={`pill ${
              data.apiStatus.usdaConfigured ? "pill-primary" : ""
            }`}
          >
            USDA API:{" "}
            {data.apiStatus.usdaConfigured ? "API Key Active" : "DEMO_KEY"}
          </span>
        </div>

        <div className="row-wrap" style={{ gap: 8 }}>
          <button
            id="strategy-load-demo-btn"
            type="button"
            className="btn btn-sm"
            disabled={seedingDemo || resetting}
            onClick={() => void handleLoadDemo()}
          >
            <Database size={14} />
            {seedingDemo ? "Seeding..." : "Load 21-Day Demo Data"}
          </button>

          {!confirmReset ? (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => setConfirmReset(true)}
            >
              <RotateCcw size={14} /> Reset All Data
            </button>
          ) : (
            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={resetting}
                onClick={() => void handleResetAll()}
              >
                {resetting ? "Clearing..." : "Confirm Erase"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmReset(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
