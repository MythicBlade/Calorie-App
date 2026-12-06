"use client";

import React from "react";
import { Check, Loader2 } from "lucide-react";
import { round1, scalePer100g, type Per100gMacros } from "@/lib/nutrition";

interface PortionLoggerProps {
  food: Per100gMacros & { serving_grams: number };
  portionGrams: string;
  onPortionChange: (value: string) => void;
  onLog: () => void;
  disabled?: boolean;
  logging?: boolean;
  include100gPreset?: boolean;
  inputId: string;
  logButtonId?: string;
}

export function PortionLogger({
  food,
  portionGrams,
  onPortionChange,
  onLog,
  disabled = false,
  logging = false,
  include100gPreset = false,
  inputId,
  logButtonId,
}: PortionLoggerProps) {
  const servingG = food.serving_grams || 100;
  const parsedGrams = Number(portionGrams);
  const activeG = Number.isFinite(parsedGrams) && parsedGrams > 0 ? parsedGrams : 0;
  const scaled = scalePer100g(food, activeG);

  return (
    <>
      <div className="row-wrap" style={{ gap: 6 }}>
        {[0.5, 1, 1.5, 2].map((mult) => {
          const g = round1(servingG * mult);
          return (
            <button
              key={mult}
              type="button"
              className={`pill-btn ${Number(portionGrams) === g ? "active" : ""}`}
              style={{ minHeight: 30, padding: "0 10px", fontSize: "0.78rem" }}
              onClick={() => onPortionChange(String(g))}
            >
              {mult}× ({g}g)
            </button>
          );
        })}
        {include100gPreset && (
          <button
            type="button"
            className={`pill-btn ${Number(portionGrams) === 100 ? "active" : ""}`}
            style={{ minHeight: 30, padding: "0 10px", fontSize: "0.78rem" }}
            onClick={() => onPortionChange("100")}
          >
            100g
          </button>
        )}
      </div>

      <div className="row-between" style={{ gap: 10 }}>
        <div className="field" style={{ width: 120 }}>
          <label className="subtle-text" htmlFor={inputId}>
            Weight (g)
          </label>
          <input
            id={inputId}
            className="input mono"
            style={{ minHeight: 38 }}
            type="number"
            min="0.1"
            step="any"
            value={portionGrams}
            onChange={(e) => onPortionChange(e.target.value)}
          />
        </div>

        <div style={{ flex: 1, textAlign: "right" }}>
          <div className="mono" style={{ fontWeight: 700, fontSize: "0.95rem" }}>
            {scaled.kcal} kcal
          </div>
          <div className="mono subtle-text">
            {scaled.protein_g}g P · {scaled.carbs_g}g C · {scaled.fat_g}g F
          </div>
        </div>

        <button
          id={logButtonId}
          type="button"
          className="btn btn-primary"
          disabled={disabled || logging || activeG <= 0}
          onClick={onLog}
        >
          {logging ? (
            <Loader2 size={16} className="spinner" />
          ) : (
            <>
              <Check size={16} /> Log
            </>
          )}
        </button>
      </div>
    </>
  );
}
