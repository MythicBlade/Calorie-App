"use client";

import React, { useEffect, useState } from "react";
import { Calculator, Database, Loader2, X } from "lucide-react";
import {
  estimateMifflinStJeorTdee,
  kgToLbs,
  lbsToKg,
} from "@/lib/adaptive-engine";
import {
  apiFetch,
  seedDemoDataClient,
  UnauthorizedError,
} from "@/lib/api-client";
import { getLocalToday } from "@/lib/date";
import type { GoalType, UserSettings, WeightUnit } from "@/lib/types";
import { useAppContext } from "./AppContext";

export function OnboardingModal() {
  const {
    isOnboardingOpen,
    setIsOnboardingOpen,
    today,
    notifyDataChanged,
    setPasscodeLocked,
    passcodeLocked,
  } = useAppContext();

  const [unit, setUnit] = useState<WeightUnit>("lbs");
  const [weight, setWeight] = useState("180");
  const [goalType, setGoalType] = useState<GoalType>("lose");
  const [weeklyRate, setWeeklyRate] = useState("-1.0");
  const [goalWeight, setGoalWeight] = useState("170");
  const [proteinTarget, setProteinTarget] = useState("150");
  const [initialTdee, setInitialTdee] = useState("2300");
  const [alreadyOnboarded, setAlreadyOnboarded] = useState(false);

  // Optional Mifflin-St Jeor Estimator
  const [showCalc, setShowCalc] = useState(false);
  const [sex, setSex] = useState<"male" | "female">("male");
  const [age, setAge] = useState("30");
  const [heightCm, setHeightCm] = useState("178");
  const [activity, setActivity] = useState("1.55");

  const [submitting, setSubmitting] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Hydrate current settings whenever modal opens so reopening doesn't reset user's baseline
  useEffect(() => {
    if (!isOnboardingOpen) return;
    let cancelled = false;
    queueMicrotask(() => {
      setError(null);
      setShowCalc(false);
    });

    async function hydrate() {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 401) {
          setPasscodeLocked(true);
          return;
        }
        if (!res.ok) return;
        const payload = (await res.json()) as { settings: UserSettings };
        const s = payload.settings;
        if (cancelled || !s) return;

        setAlreadyOnboarded(s.onboarding_completed);
        if (s.onboarding_completed) {
          const u = s.weight_unit;
          setUnit(u);
          setGoalType(s.goal_type);
          setWeeklyRate(String(s.weekly_rate_lbs));
          setGoalWeight(
            s.goal_weight_lbs !== null
              ? String(u === "kg" ? lbsToKg(s.goal_weight_lbs) : s.goal_weight_lbs)
              : ""
          );
          setProteinTarget(String(Math.round(s.protein_target_g)));
          setInitialTdee(String(Math.round(s.current_tdee_kcal)));
          setWeight("");
        }
      } catch {
        // ignore transient hydrate failures
      }
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [isOnboardingOpen, setPasscodeLocked]);

  useEffect(() => {
    if (!isOnboardingOpen || passcodeLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOnboardingOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOnboardingOpen, passcodeLocked, setIsOnboardingOpen]);

  if (!isOnboardingOpen) return null;

  const parsedWeightNum = Number(weight);
  const hasValidWeight =
    weight.trim() !== "" && Number.isFinite(parsedWeightNum) && parsedWeightNum > 0;
  const currentWeightLbs = hasValidWeight
    ? unit === "kg"
      ? kgToLbs(parsedWeightNum)
      : parsedWeightNum
    : 180;

  const handleUnitChange = (nextUnit: WeightUnit) => {
    if (nextUnit === unit) return;
    const conv = nextUnit === "kg" ? lbsToKg : kgToLbs;
    if (weight.trim() && Number.isFinite(Number(weight)) && Number(weight) > 0) {
      setWeight(String(conv(Number(weight))));
    }
    if (
      goalWeight.trim() &&
      Number.isFinite(Number(goalWeight)) &&
      Number(goalWeight) > 0
    ) {
      setGoalWeight(String(conv(Number(goalWeight))));
    }
    setUnit(nextUnit);
  };

  const applyMifflin = () => {
    const est = estimateMifflinStJeorTdee({
      sex,
      ageYears: Math.max(14, Number(age) || 30),
      heightCm: Math.max(120, Number(heightCm) || 175),
      weightLbs: currentWeightLbs,
      activityMultiplier: Number(activity) || 1.55,
    });
    setInitialTdee(String(est));
    setShowCalc(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!alreadyOnboarded && !hasValidWeight) {
      setError("Enter a valid positive current weight.");
      return;
    }
    if (weight.trim() !== "" && !hasValidWeight) {
      setError("Weight must be greater than zero.");
      return;
    }

    setSubmitting(true);
    try {
      const localToday = today || getLocalToday();
      const rawRate = goalType === "maintain" ? 0 : Number(weeklyRate) || 0;
      const rateNum =
        goalType === "lose"
          ? -Math.abs(rawRate)
          : goalType === "gain"
            ? Math.abs(rawRate)
            : 0;
      const goalWtLbs = goalWeight.trim()
        ? unit === "kg"
          ? kgToLbs(Number(goalWeight))
          : Number(goalWeight)
        : null;

      await apiFetch(
        "/api/settings",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            onboarding_completed: true,
            weight_unit: unit,
            goal_type: goalType,
            weekly_rate_lbs: rateNum,
            goal_weight_lbs: goalWtLbs,
            protein_target_g: Math.max(30, Number(proteinTarget) || 150),
            initial_tdee_kcal: Math.max(800, Number(initialTdee) || 2200),
            ...(hasValidWeight
              ? {
                  initial_weight_lbs: currentWeightLbs,
                  initial_weight_date: localToday,
                }
              : {}),
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not save onboarding settings.",
        }
      );

      notifyDataChanged();
      setIsOnboardingOpen(false);
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Failed to save setup.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoadDemo = async () => {
    setError(null);
    setSeedingDemo(true);
    try {
      await seedDemoDataClient(today || getLocalToday(), () =>
        setPasscodeLocked(true)
      );
      notifyDataChanged();
      setIsOnboardingOpen(false);
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(
          err instanceof Error ? err.message : "Failed to load demo data."
        );
      }
    } finally {
      setSeedingDemo(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setIsOnboardingOpen(false);
      }}
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <div>
            <h2 id="onboarding-title" className="modal-title">
              Set Your Baseline
            </h2>
            <div className="subtle-text">
              The adaptive engine calibrates your true TDEE from here.
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setIsOnboardingOpen(false)}
            aria-label="Close setup"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <button
            id="onboarding-demo-btn"
            type="button"
            className="btn"
            style={{
              background: "var(--primary-soft)",
              borderColor: "transparent",
              color: "var(--primary)",
            }}
            disabled={seedingDemo || submitting}
            onClick={() => void handleLoadDemo()}
          >
            {seedingDemo ? (
              <>
                <Loader2 size={16} className="spinner" /> Loading 21-Day Demo...
              </>
            ) : (
              <>
                <Database size={16} /> Load 21-Day Demo Data (Recommended to
                Explore)
              </>
            )}
          </button>

          <hr className="divider" />

          <form noValidate onSubmit={handleSave} className="field" style={{ gap: 12 }}>
            <div className="grid-2">
              <div className="field">
                <label className="field-label" htmlFor="ob-unit">
                  Weight Unit
                </label>
                <select
                  id="ob-unit"
                  className="select"
                  value={unit}
                  onChange={(e) =>
                    handleUnitChange(e.target.value as WeightUnit)
                  }
                >
                  <option value="lbs">Pounds (lbs)</option>
                  <option value="kg">Kilograms (kg)</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="ob-weight">
                  {alreadyOnboarded
                    ? `Log Today Weight (${unit}, optional)`
                    : `Current Weight (${unit})`}
                </label>
                <input
                  id="ob-weight"
                  className="input mono"
                  type="number"
                  min="20"
                  max="1500"
                  step="any"
                  required={!alreadyOnboarded}
                  placeholder={alreadyOnboarded ? "Leave blank to keep" : ""}
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label className="field-label" htmlFor="ob-goal">
                  Goal
                </label>
                <select
                  id="ob-goal"
                  className="select"
                  value={goalType}
                  onChange={(e) => {
                    const g = e.target.value as GoalType;
                    setGoalType(g);
                    if (g === "maintain") setWeeklyRate("0");
                    if (g === "lose") setWeeklyRate("-1.0");
                    if (g === "gain") setWeeklyRate("0.5");
                  }}
                >
                  <option value="lose">Lose Weight</option>
                  <option value="maintain">Maintain</option>
                  <option value="gain">Gain Lean Mass</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="ob-rate">
                  Weekly Rate (lbs/wk)
                </label>
                <input
                  id="ob-rate"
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

            <div className="grid-2">
              <div className="field">
                <label className="field-label" htmlFor="ob-protein">
                  Daily Protein Floor (g)
                </label>
                <div className="row-between" style={{ gap: 6 }}>
                  <input
                    id="ob-protein"
                    className="input mono"
                    type="number"
                    min="30"
                    max="500"
                    value={proteinTarget}
                    onChange={(e) => setProteinTarget(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="Set to 0.8g per lb"
                    onClick={() =>
                      setProteinTarget(
                        String(Math.round(currentWeightLbs * 0.8))
                      )
                    }
                  >
                    0.8g/lb
                  </button>
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="ob-goal-wt">
                  Goal Weight ({unit})
                </label>
                <input
                  id="ob-goal-wt"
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
            </div>

            <div className="field">
              <div className="row-between">
                <label className="field-label" htmlFor="ob-tdee">
                  Starting Expenditure Estimate (kcal)
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowCalc((v) => !v)}
                >
                  <Calculator size={14} /> Estimate
                </button>
              </div>
              <input
                id="ob-tdee"
                className="input mono"
                type="number"
                min="800"
                max="6500"
                value={initialTdee}
                onChange={(e) => setInitialTdee(e.target.value)}
              />
            </div>

            {showCalc && (
              <div
                className="card card-compact field"
                style={{ background: "var(--surface-muted)", gap: 10 }}
              >
                <div className="grid-3">
                  <select
                    className="select"
                    aria-label="Biological sex"
                    value={sex}
                    onChange={(e) =>
                      setSex(e.target.value as "male" | "female")
                    }
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                  <input
                    className="input mono"
                    type="number"
                    placeholder="Age"
                    aria-label="Age in years"
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                  />
                  <input
                    className="input mono"
                    type="number"
                    placeholder="Height cm"
                    aria-label="Height in centimeters"
                    value={heightCm}
                    onChange={(e) => setHeightCm(e.target.value)}
                  />
                </div>
                <div className="row-between" style={{ gap: 8 }}>
                  <select
                    className="select"
                    aria-label="Activity level"
                    value={activity}
                    onChange={(e) => setActivity(e.target.value)}
                  >
                    <option value="1.2">Sedentary (1.2×)</option>
                    <option value="1.375">Lightly Active (1.375×)</option>
                    <option value="1.55">Moderately Active (1.55×)</option>
                    <option value="1.725">Very Active (1.725×)</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={applyMifflin}
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="alert-box alert-danger" role="alert">
                {error}
              </div>
            )}

            <button
              id="onboarding-save-btn"
              type="submit"
              className="btn btn-primary"
              disabled={submitting || seedingDemo}
            >
              {submitting ? "Saving..." : "Start Tracking"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
