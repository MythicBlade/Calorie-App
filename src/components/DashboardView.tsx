"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Database,
  Flame,
  Loader2,
  Moon,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import {
  apiFetch,
  seedDemoDataClient,
  UnauthorizedError,
} from "@/lib/api-client";
import { addDays, formatDisplayDate, getLocalToday } from "@/lib/date";
import { scaleMacrosByRatio, type ScaledMacros } from "@/lib/nutrition";
import type {
  DayMetaRecord,
  FoodLogRecord,
  MacroTargets,
  UserSettings,
} from "@/lib/types";
import { useAppContext } from "./AppContext";

interface DashboardPayload {
  date: string;
  today: string;
  logs: FoodLogRecord[];
  dayMeta: DayMetaRecord;
  totals: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  settings: UserSettings;
  macroTargets: MacroTargets;
  checkinDue: boolean;
  estimatedTdeeKcal: number;
}

function formatLogTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function numOrZero(str: string): number {
  const n = Number(str);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function DashboardView() {
  const {
    today,
    activeDate,
    setActiveDate,
    openAddModal,
    dataVersion,
    notifyDataChanged,
    setIsOnboardingOpen,
    setPasscodeLocked,
    passcodeLocked,
  } = useAppContext();

  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [togglingFast, setTogglingFast] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const onboardingPromptedRef = useRef(false);

  // Edit log dialog state + mutable scaling anchor
  const [editingLog, setEditingLog] = useState<FoodLogRecord | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editGrams, setEditGrams] = useState("");
  const [editKcal, setEditKcal] = useState("");
  const [editP, setEditP] = useState("");
  const [editC, setEditC] = useState("");
  const [editF, setEditF] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const editAnchorRef = useRef<{ grams: number; macros: ScaledMacros }>({
    grams: 0,
    macros: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
  });

  useEffect(() => {
    void dataVersion;
    void retryNonce;
    if (!activeDate || !today) return;
    let cancelled = false;

    async function fetchDashboard() {
      try {
        const json = await apiFetch<DashboardPayload>(
          `/api/dashboard?date=${encodeURIComponent(activeDate!)}&today=${encodeURIComponent(today!)}`,
          { cache: "no-store" },
          {
            onUnauthorized: () => setPasscodeLocked(true),
            fallbackError: "Failed to load dashboard.",
          }
        );
        if (cancelled) return;
        setError(null);
        setData(json);

        if (
          !json.settings.onboarding_completed &&
          json.logs.length === 0 &&
          !onboardingPromptedRef.current
        ) {
          onboardingPromptedRef.current = true;
          setIsOnboardingOpen(true);
        }
      } catch (err) {
        if (!cancelled && !(err instanceof UnauthorizedError)) {
          setError(
            err instanceof Error ? err.message : "Could not load dashboard."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void fetchDashboard();
    return () => {
      cancelled = true;
    };
  }, [
    activeDate,
    today,
    dataVersion,
    retryNonce,
    setIsOnboardingOpen,
    setPasscodeLocked,
  ]);

  useEffect(() => {
    if (!editingLog || passcodeLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditingLog(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingLog, passcodeLocked]);

  const handleToggleFasting = async () => {
    if (!data) return;
    setTogglingFast(true);
    setError(null);
    try {
      await apiFetch(
        "/api/day-meta",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: data.date,
            is_fasting: !data.dayMeta.is_fasting,
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not update fasting state.",
        }
      );
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Update failed.");
      }
    } finally {
      setTogglingFast(false);
    }
  };

  const handleQuickDemo = async () => {
    setSeedingDemo(true);
    setError(null);
    try {
      await seedDemoDataClient(today || getLocalToday(), () =>
        setPasscodeLocked(true)
      );
      setIsOnboardingOpen(false);
      notifyDataChanged();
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

  const openEditLog = (log: FoodLogRecord) => {
    setEditingLog(log);
    setEditError(null);
    setEditLabel(log.label);
    setEditGrams(String(log.grams));
    setEditKcal(String(log.kcal));
    setEditP(String(log.protein_g));
    setEditC(String(log.carbs_g));
    setEditF(String(log.fat_g));
    editAnchorRef.current = {
      grams: log.grams > 0 ? log.grams : 0,
      macros: {
        kcal: log.kcal,
        protein_g: log.protein_g,
        carbs_g: log.carbs_g,
        fat_g: log.fat_g,
      },
    };
  };

  const handleEditGramsChange = (val: string) => {
    setEditGrams(val);
    if (!val.trim()) return;
    const g = Number(val);
    if (!Number.isFinite(g) || g < 0) return;

    const anchor = editAnchorRef.current;
    if (anchor.grams > 0) {
      const scaled = scaleMacrosByRatio(anchor.macros, g / anchor.grams);
      setEditKcal(String(scaled.kcal));
      setEditP(String(scaled.protein_g));
      setEditC(String(scaled.carbs_g));
      setEditF(String(scaled.fat_g));
    }
  };

  const handleEditGramsBlur = () => {
    if (editAnchorRef.current.grams > 0) return;
    const g = numOrZero(editGrams);
    if (g > 0) {
      editAnchorRef.current = {
        grams: g,
        macros: {
          kcal: numOrZero(editKcal),
          protein_g: numOrZero(editP),
          carbs_g: numOrZero(editC),
          fat_g: numOrZero(editF),
        },
      };
    }
  };

  const handleEditMacroChange = (
    field: "kcal" | "protein_g" | "carbs_g" | "fat_g",
    val: string
  ) => {
    if (field === "kcal") setEditKcal(val);
    if (field === "protein_g") setEditP(val);
    if (field === "carbs_g") setEditC(val);
    if (field === "fat_g") setEditF(val);

    const curG = numOrZero(editGrams);
    editAnchorRef.current = {
      grams: curG > 0 ? curG : editAnchorRef.current.grams,
      macros: {
        kcal: field === "kcal" ? numOrZero(val) : numOrZero(editKcal),
        protein_g: field === "protein_g" ? numOrZero(val) : numOrZero(editP),
        carbs_g: field === "carbs_g" ? numOrZero(val) : numOrZero(editC),
        fat_g: field === "fat_g" ? numOrZero(val) : numOrZero(editF),
      },
    };
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      await apiFetch(
        `/api/logs/${editingLog.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            label: editLabel.trim() || editingLog.label,
            grams: numOrZero(editGrams),
            kcal: Math.round(numOrZero(editKcal)),
            protein_g: numOrZero(editP),
            carbs_g: numOrZero(editC),
            fat_g: numOrZero(editF),
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not update log.",
        }
      );
      setEditingLog(null);
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setEditError(
          err instanceof Error ? err.message : "Failed to update log."
        );
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteEdit = async () => {
    if (!editingLog) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      await apiFetch(
        `/api/logs/${editingLog.id}`,
        { method: "DELETE" },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not delete log.",
        }
      );
      setEditingLog(null);
      notifyDataChanged();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setEditError(
          err instanceof Error ? err.message : "Failed to delete log."
        );
      }
    } finally {
      setSavingEdit(false);
    }
  };

  if (!activeDate || !today || (loading && !data)) {
    return (
      <div className="card" style={{ padding: "36px 20px", textAlign: "center" }}>
        <Loader2
          size={22}
          className="spinner"
          style={{ color: "var(--primary)" }}
        />
        <div className="muted-text" style={{ marginTop: 10 }}>
          Loading today&apos;s intake...
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="card field" style={{ gap: 12, textAlign: "center", padding: "28px 18px" }}>
        <div className="alert-box alert-danger" role="alert">
          {error || "Could not load dashboard."}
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

  const targetKcal = data.macroTargets.kcal;
  const consumedKcal = data.totals.kcal;
  const remainingKcal = targetKcal - consumedKcal;
  const kcalPct = Math.min(
    100,
    Math.round((consumedKcal / Math.max(1, targetKcal)) * 100)
  );
  const overBudget = consumedKcal > targetKcal * 1.05;

  const macroRows = [
    {
      name: "Protein",
      val: data.totals.protein_g,
      target: data.macroTargets.protein_g,
      color: "var(--protein)",
    },
    {
      name: "Carbs",
      val: data.totals.carbs_g,
      target: data.macroTargets.carbs_g,
      color: "var(--carbs)",
    },
    {
      name: "Fat",
      val: data.totals.fat_g,
      target: data.macroTargets.fat_g,
      color: "var(--fat)",
    },
  ];

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {formatDisplayDate(activeDate, today)}
          </h1>
          <div className="subtle-text mono">{activeDate}</div>
        </div>

        <div className="date-nav" aria-label="Date navigation">
          <button
            id="prev-day-btn"
            type="button"
            className="date-nav-btn"
            onClick={() => setActiveDate(addDays(activeDate, -1))}
            aria-label="Previous day"
          >
            <ChevronLeft size={17} />
          </button>

          <label className="date-nav-label">
            <Calendar size={14} />
            <span>{activeDate === today ? "Today" : activeDate.slice(5)}</span>
            <input
              id="date-picker-input"
              className="date-input-overlay"
              type="date"
              value={activeDate}
              onChange={(e) => {
                if (e.target.value) setActiveDate(e.target.value);
              }}
              aria-label="Choose date"
            />
          </label>

          <button
            id="next-day-btn"
            type="button"
            className="date-nav-btn"
            onClick={() => setActiveDate(addDays(activeDate, 1))}
            aria-label="Next day"
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>

      {data.checkinDue && (
        <Link
          href="/strategy"
          id="dashboard-checkin-alert"
          className="card card-compact row-between"
          style={{
            textDecoration: "none",
            borderColor: "var(--primary)",
            background: "var(--primary-soft)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Flame
              size={18}
              style={{ color: "var(--primary)", flexShrink: 0 }}
            />
            <div>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: "0.9rem",
                  color: "var(--primary)",
                }}
              >
                Weekly Check-In Ready
              </div>
              <div className="subtle-text" style={{ color: "var(--text)" }}>
                Review your updated expenditure &amp; calorie adjustment
              </div>
            </div>
          </div>
          <ArrowRight
            size={18}
            style={{ color: "var(--primary)", flexShrink: 0 }}
          />
        </Link>
      )}

      {error && (
        <div className="alert-box alert-danger" role="alert">
          {error}
        </div>
      )}

      <section
        className="card calorie-hero"
        aria-label="Daily calorie and macro progress"
      >
        <div className="calorie-header">
          <div>
            <div
              className="subtle-text"
              style={{ fontWeight: 600, marginBottom: 4 }}
            >
              Calories Consumed
            </div>
            <div className="tabular">
              <span id="dashboard-consumed-kcal" className="calorie-big">
                {consumedKcal.toLocaleString()}
              </span>
              <span className="calorie-unit">
                / {targetKcal.toLocaleString()} kcal
              </span>
            </div>
          </div>

          <div className="calorie-meta tabular">
            <div
              style={{
                fontWeight: 700,
                color: remainingKcal < 0 ? "var(--warning)" : "var(--text)",
              }}
            >
              {remainingKcal >= 0
                ? `${remainingKcal.toLocaleString()} left`
                : `${Math.abs(remainingKcal).toLocaleString()} over`}
            </div>
            <div className="subtle-text">
              Est. TDEE {data.estimatedTdeeKcal.toLocaleString()} kcal
            </div>
          </div>
        </div>

        <div
          className="progress-track"
          role="progressbar"
          aria-label="Daily calories progress"
          aria-valuenow={kcalPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="progress-fill"
            style={{
              width: `${kcalPct}%`,
              background: overBudget ? "var(--warning)" : "var(--primary)",
            }}
          />
        </div>

        <div className="macro-grid">
          {macroRows.map((m) => {
            const pct = Math.min(
              100,
              Math.round((m.val / Math.max(1, m.target)) * 100)
            );
            return (
              <div key={m.name} className="macro-cell">
                <div className="macro-top">
                  <span className="macro-name">{m.name}</span>
                  <span className="macro-nums tabular">
                    {Math.round(m.val)}
                    <span className="subtle-text">/{m.target}g</span>
                  </span>
                </div>
                <div
                  className="progress-track progress-track-sm"
                  role="progressbar"
                  aria-label={`${m.name} progress`}
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="progress-fill"
                    style={{ width: `${pct}%`, background: m.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="field" style={{ gap: 10 }} aria-label="Logged meals">
        <div className="row-between">
          <h2 className="section-title">Food Log ({data.logs.length})</h2>

          <div className="row-wrap" style={{ gap: 8 }}>
            {(data.logs.length === 0 || data.dayMeta.is_fasting) && (
              <button
                id="toggle-fasting-btn"
                type="button"
                aria-pressed={data.dayMeta.is_fasting}
                className={`pill-btn ${data.dayMeta.is_fasting ? "active" : ""}`}
                disabled={togglingFast}
                onClick={() => void handleToggleFasting()}
              >
                <Moon size={14} />
                <span>
                  {data.dayMeta.is_fasting
                    ? "Fasting Day Active"
                    : "Mark Fasting Day"}
                </span>
              </button>
            )}
            <button
              id="inline-add-food-btn"
              type="button"
              className="btn btn-sm"
              onClick={() => openAddModal()}
            >
              <Plus size={15} /> Log Food
            </button>
          </div>
        </div>

        {data.dayMeta.is_fasting && data.logs.length === 0 && (
          <div className="alert-box alert-info">
            <Moon size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Intentional Fast Recorded.</strong> This 0 kcal day counts
              toward your 7-day compliance and true rolling average intake.
            </div>
          </div>
        )}

        {data.logs.length === 0 && !data.dayMeta.is_fasting ? (
          <div
            className="card"
            style={{ textAlign: "center", padding: "26px 18px" }}
          >
            <div style={{ fontWeight: 600, marginBottom: 6 }}>
              No meals logged for{" "}
              {formatDisplayDate(activeDate, today).toLowerCase()}
            </div>
            <div className="muted-text" style={{ marginBottom: 16 }}>
              Tap + to scan a barcode, search USDA/local foods, snap a meal
              photo, or quick-add macros.
            </div>
            <div className="row-wrap" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openAddModal()}
              >
                <Plus size={15} /> Add First Meal
              </button>
              {!data.settings.onboarding_completed && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={seedingDemo}
                  onClick={() => void handleQuickDemo()}
                >
                  <Database size={14} />
                  {seedingDemo ? "Loading..." : "Load 21-Day Demo"}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="log-list">
            {data.logs.map((log) => (
              <button
                key={log.id}
                type="button"
                className="log-row"
                onClick={() => openEditLog(log)}
              >
                <div className="log-row-main">
                  <div className="log-title">{log.label}</div>
                  <div className="log-sub tabular">
                    {formatLogTime(log.logged_at) && (
                      <span>{formatLogTime(log.logged_at)}</span>
                    )}
                    {log.grams > 0 && <span>· {Math.round(log.grams)}g</span>}
                    <span>
                      · {log.protein_g}P / {log.carbs_g}C / {log.fat_g}F
                    </span>
                  </div>
                </div>
                <div className="log-kcal tabular">
                  <div className="log-kcal-num">{log.kcal}</div>
                  <div className="subtle-text">kcal</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {editingLog && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-log-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingLog(null);
          }}
        >
          <div className="modal-sheet">
            <div className="modal-header">
              <h2 id="edit-log-title" className="modal-title">
                Edit Entry
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditingLog(null)}
                aria-label="Close edit dialog"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="modal-body">
              <div className="field">
                <label className="field-label" htmlFor="edit-log-label">
                  Label
                </label>
                <input
                  id="edit-log-label"
                  className="input"
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                />
              </div>

              <div className="grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="edit-log-grams">
                    Portion (g)
                  </label>
                  <input
                    id="edit-log-grams"
                    className="input mono"
                    type="number"
                    min="0"
                    step="any"
                    value={editGrams}
                    onChange={(e) => handleEditGramsChange(e.target.value)}
                    onBlur={handleEditGramsBlur}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="edit-log-kcal">
                    Calories (kcal)
                  </label>
                  <input
                    id="edit-log-kcal"
                    className="input mono"
                    type="number"
                    min="0"
                    step="any"
                    value={editKcal}
                    onChange={(e) =>
                      handleEditMacroChange("kcal", e.target.value)
                    }
                  />
                </div>
              </div>

              <div className="grid-3">
                <div className="field">
                  <label className="field-label" htmlFor="edit-log-p">
                    Protein (g)
                  </label>
                  <input
                    id="edit-log-p"
                    className="input mono"
                    type="number"
                    min="0"
                    step="any"
                    value={editP}
                    onChange={(e) =>
                      handleEditMacroChange("protein_g", e.target.value)
                    }
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="edit-log-c">
                    Carbs (g)
                  </label>
                  <input
                    id="edit-log-c"
                    className="input mono"
                    type="number"
                    min="0"
                    step="any"
                    value={editC}
                    onChange={(e) =>
                      handleEditMacroChange("carbs_g", e.target.value)
                    }
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="edit-log-f">
                    Fat (g)
                  </label>
                  <input
                    id="edit-log-f"
                    className="input mono"
                    type="number"
                    min="0"
                    step="any"
                    value={editF}
                    onChange={(e) =>
                      handleEditMacroChange("fat_g", e.target.value)
                    }
                  />
                </div>
              </div>

              {editError && (
                <div className="alert-box alert-danger" role="alert">
                  {editError}
                </div>
              )}

              <div className="row-between" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={savingEdit}
                  onClick={() => void handleDeleteEdit()}
                >
                  <Trash2 size={16} /> Delete
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  disabled={savingEdit}
                >
                  {savingEdit ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
