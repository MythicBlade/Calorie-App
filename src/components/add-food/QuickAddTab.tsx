"use client";

import React, { useState } from "react";
import { Loader2, Zap } from "lucide-react";
import { apiFetch, UnauthorizedError } from "@/lib/api-client";
import { getLocalToday } from "@/lib/date";
import { useAppContext } from "../AppContext";

interface QuickAddTabProps {
  onDone: () => void;
}

export function QuickAddTab({ onDone }: QuickAddTabProps) {
  const { activeDate, notifyDataChanged, setPasscodeLocked } = useAppContext();
  const [label, setLabel] = useState("");
  const [kcal, setKcal] = useState("");
  const [protein, setProtein] = useState("");
  const [carbs, setCarbs] = useState("");
  const [fat, setFat] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedKcal = Number(kcal);
    if (!Number.isFinite(parsedKcal) || parsedKcal < 0 || kcal.trim() === "") {
      setError("Enter a valid calorie amount (kcal).");
      return;
    }

    const p = protein.trim() ? Math.max(0, Number(protein) || 0) : 0;
    const c = carbs.trim() ? Math.max(0, Number(carbs) || 0) : 0;
    const f = fat.trim() ? Math.max(0, Number(fat) || 0) : 0;

    setSubmitting(true);
    try {
      const targetDate = activeDate || getLocalToday();
      await apiFetch(
        "/api/logs",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: targetDate,
            items: [
              {
                food_id: null,
                label: label.trim() || "Quick Add",
                grams: 0,
                kcal: Math.round(parsedKcal),
                protein_g: p,
                carbs_g: c,
                fat_g: f,
                source: "quick",
              },
            ],
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not save quick add.",
        }
      );

      notifyDataChanged();
      onDone();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Failed to save.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="field" style={{ gap: 14 }}>
      <div className="field">
        <label className="field-label" htmlFor="quick-label">
          Label (optional)
        </label>
        <input
          id="quick-label"
          className="input"
          type="text"
          placeholder="e.g. Restaurant lunch, Latte, Snack"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor="quick-kcal">
          Calories (kcal) *
        </label>
        <input
          id="quick-kcal"
          className="input mono"
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          required
          autoFocus
          placeholder="e.g. 450"
          value={kcal}
          onChange={(e) => setKcal(e.target.value)}
        />
      </div>

      <div className="grid-3">
        <div className="field">
          <label className="field-label" htmlFor="quick-protein">
            Protein (g)
          </label>
          <input
            id="quick-protein"
            className="input mono"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder="0"
            value={protein}
            onChange={(e) => setProtein(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="quick-carbs">
            Carbs (g)
          </label>
          <input
            id="quick-carbs"
            className="input mono"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder="0"
            value={carbs}
            onChange={(e) => setCarbs(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="quick-fat">
            Fat (g)
          </label>
          <input
            id="quick-fat"
            className="input mono"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder="0"
            value={fat}
            onChange={(e) => setFat(e.target.value)}
          />
        </div>
      </div>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          {error}
        </div>
      )}

      <button
        id="quick-add-submit"
        type="submit"
        className="btn btn-primary"
        disabled={submitting}
      >
        {submitting ? (
          <>
            <Loader2 size={17} className="spinner" /> Logging...
          </>
        ) : (
          <>
            <Zap size={17} /> Log Quick Add
          </>
        )}
      </button>
    </form>
  );
}
