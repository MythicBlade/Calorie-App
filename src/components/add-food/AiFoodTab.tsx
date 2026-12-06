"use client";

import React, { useState } from "react";
import { Camera, Loader2, Sparkles, Trash2, X } from "lucide-react";
import { apiFetch, UnauthorizedError } from "@/lib/api-client";
import { getLocalToday } from "@/lib/date";
import {
  compressImageToBase64,
  syncLocalCacheFromServer,
} from "@/lib/local-cache";
import { scaleMacrosByRatio, type ScaledMacros } from "@/lib/nutrition";
import type { AiRecognizedItem } from "@/lib/types";
import { useAppContext } from "../AppContext";

interface EditableAiItem {
  id: string;
  name: string;
  confidence: AiRecognizedItem["confidence"];
  gramsStr: string;
  kcalStr: string;
  proteinStr: string;
  carbsStr: string;
  fatStr: string;
  anchorGrams: number;
  anchorMacros: ScaledMacros;
}

interface AiFoodTabProps {
  onDone: () => void;
}

function numOrZero(str: string): number {
  const n = Number(str);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function AiFoodTab({ onDone }: AiFoodTabProps) {
  const { activeDate, notifyDataChanged, setPasscodeLocked } = useAppContext();
  const [text, setText] = useState("");
  const [imageData, setImageData] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unconfigured, setUnconfigured] = useState(false);
  const [items, setItems] = useState<EditableAiItem[] | null>(null);
  const [saveToFoods, setSaveToFoods] = useState(true);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageToBase64(file);
      setImageData(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not process image.");
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() && !imageData) {
      setError("Describe your meal, attach a photo, or both.");
      return;
    }

    setAnalyzing(true);
    setError(null);
    setUnconfigured(false);

    try {
      const res = await fetch("/api/ai/analyze-food", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text.trim() || undefined,
          imageBase64: imageData?.base64,
          mimeType: imageData?.mimeType,
        }),
      });

      if (res.status === 401) {
        setPasscodeLocked(true);
        return;
      }

      const payload = await res.json().catch(() => ({}));
      if (res.status === 503 && payload.code === "GEMINI_UNCONFIGURED") {
        setUnconfigured(true);
        return;
      }
      if (!res.ok) {
        throw new Error(payload.error || "Gemini analysis failed.");
      }

      const parsedItems = (payload.items || []) as AiRecognizedItem[];
      if (parsedItems.length === 0) {
        setError("No recognizable food items found. Try adding more detail.");
        return;
      }

      setItems(
        parsedItems.map((it) => ({
          id: crypto.randomUUID(),
          name: it.name,
          confidence: it.confidence,
          gramsStr: String(it.estimated_grams),
          kcalStr: String(Math.round(it.kcal)),
          proteinStr: String(it.protein_g),
          carbsStr: String(it.carbs_g),
          fatStr: String(it.fat_g),
          anchorGrams: it.estimated_grams > 0 ? it.estimated_grams : 0,
          anchorMacros: {
            kcal: Math.round(it.kcal),
            protein_g: it.protein_g,
            carbs_g: it.carbs_g,
            fat_g: it.fat_g,
          },
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI analysis failed.");
    } finally {
      setAnalyzing(false);
    }
  };

  const updateItemGrams = (id: string, nextGramsStr: string) => {
    setItems((prev) =>
      prev
        ? prev.map((it) => {
            if (it.id !== id) return it;
            if (!nextGramsStr.trim()) {
              return { ...it, gramsStr: nextGramsStr };
            }
            const parsedG = Number(nextGramsStr);
            if (!Number.isFinite(parsedG) || parsedG < 0) {
              return { ...it, gramsStr: nextGramsStr };
            }
            if (it.anchorGrams > 0) {
              const scaled = scaleMacrosByRatio(
                it.anchorMacros,
                parsedG / it.anchorGrams
              );
              return {
                ...it,
                gramsStr: nextGramsStr,
                kcalStr: String(scaled.kcal),
                proteinStr: String(scaled.protein_g),
                carbsStr: String(scaled.carbs_g),
                fatStr: String(scaled.fat_g),
              };
            }
            return { ...it, gramsStr: nextGramsStr };
          })
        : null
    );
  };

  const commitItemGramsAnchor = (id: string) => {
    setItems((prev) =>
      prev
        ? prev.map((it) => {
            if (it.id !== id || it.anchorGrams > 0) return it;
            const parsedG = numOrZero(it.gramsStr);
            if (parsedG <= 0) return it;
            return {
              ...it,
              anchorGrams: parsedG,
              anchorMacros: {
                kcal: numOrZero(it.kcalStr),
                protein_g: numOrZero(it.proteinStr),
                carbs_g: numOrZero(it.carbsStr),
                fat_g: numOrZero(it.fatStr),
              },
            };
          })
        : null
    );
  };

  const updateItemField = (
    id: string,
    field: "name" | "kcalStr" | "proteinStr" | "carbsStr" | "fatStr",
    value: string
  ) => {
    setItems((prev) =>
      prev
        ? prev.map((it) => {
            if (it.id !== id) return it;
            if (field === "name") return { ...it, name: value };

            const updated = { ...it, [field]: value };
            const curG = numOrZero(updated.gramsStr);
            return {
              ...updated,
              anchorGrams: curG > 0 ? curG : updated.anchorGrams,
              anchorMacros: {
                kcal: numOrZero(updated.kcalStr),
                protein_g: numOrZero(updated.proteinStr),
                carbs_g: numOrZero(updated.carbsStr),
                fat_g: numOrZero(updated.fatStr),
              },
            };
          })
        : null
    );
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      if (!prev) return null;
      const next = prev.filter((it) => it.id !== id);
      return next.length > 0 ? next : null;
    });
  };

  const handleConfirmLog = async () => {
    if (!items || items.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const targetDate = activeDate || getLocalToday();
      await apiFetch(
        "/api/logs",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: targetDate,
            items: items.map((it) => ({
              food_id: null,
              save_to_foods: saveToFoods,
              label: it.name.trim() || "AI Meal Item",
              grams: numOrZero(it.gramsStr),
              kcal: Math.round(numOrZero(it.kcalStr)),
              protein_g: numOrZero(it.proteinStr),
              carbs_g: numOrZero(it.carbsStr),
              fat_g: numOrZero(it.fatStr),
              source: "ai",
            })),
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Failed to log items.",
        }
      );

      if (saveToFoods) {
        syncLocalCacheFromServer().catch(() => {});
      }
      notifyDataChanged();
      onDone();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Failed to save log.");
      }
    } finally {
      setSaving(false);
    }
  };

  if (items) {
    const totalKcal = items.reduce((s, i) => s + numOrZero(i.kcalStr), 0);
    const totalP =
      Math.round(items.reduce((s, i) => s + numOrZero(i.proteinStr), 0) * 10) /
      10;
    const totalC =
      Math.round(items.reduce((s, i) => s + numOrZero(i.carbsStr), 0) * 10) /
      10;
    const totalF =
      Math.round(items.reduce((s, i) => s + numOrZero(i.fatStr), 0) * 10) / 10;

    return (
      <div className="field" style={{ gap: 12 }}>
        <div className="row-between">
          <div>
            <div className="section-title">Confirm Parsed Items</div>
            <div className="subtle-text">
              Adjust grams (scales macros) or edit any estimate before logging.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setItems(null)}
          >
            Back
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {items.map((item) => (
            <div
              key={item.id}
              className="card card-compact"
              style={{ gap: 10, display: "flex", flexDirection: "column" }}
            >
              <div className="row-between" style={{ gap: 8 }}>
                <input
                  className="input"
                  style={{ minHeight: 36, fontWeight: 600 }}
                  value={item.name}
                  onChange={(e) =>
                    updateItemField(item.id, "name", e.target.value)
                  }
                  aria-label="Food item name"
                />
                <span
                  className={`pill ${
                    item.confidence === "high"
                      ? "pill-primary"
                      : item.confidence === "medium"
                        ? "pill-warning"
                        : "pill-danger"
                  }`}
                >
                  {item.confidence}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 36, height: 36 }}
                  onClick={() => removeItem(item.id)}
                  aria-label={`Remove ${item.name}`}
                >
                  <Trash2 size={15} />
                </button>
              </div>

              <div className="macro-edit-grid">
                <div className="field">
                  <label className="subtle-text" htmlFor={`ai-g-${item.id}`}>
                    Grams
                  </label>
                  <input
                    id={`ai-g-${item.id}`}
                    className="input mono"
                    style={{
                      minHeight: 34,
                      padding: "4px 8px",
                      fontSize: "0.84rem",
                    }}
                    type="number"
                    min="0"
                    step="any"
                    value={item.gramsStr}
                    onChange={(e) => updateItemGrams(item.id, e.target.value)}
                    onBlur={() => commitItemGramsAnchor(item.id)}
                  />
                </div>
                <div className="field">
                  <label className="subtle-text" htmlFor={`ai-k-${item.id}`}>
                    kcal
                  </label>
                  <input
                    id={`ai-k-${item.id}`}
                    className="input mono"
                    style={{
                      minHeight: 34,
                      padding: "4px 8px",
                      fontSize: "0.84rem",
                    }}
                    type="number"
                    min="0"
                    step="1"
                    value={item.kcalStr}
                    onChange={(e) =>
                      updateItemField(item.id, "kcalStr", e.target.value)
                    }
                  />
                </div>
                <div className="field">
                  <label className="subtle-text" htmlFor={`ai-p-${item.id}`}>
                    P (g)
                  </label>
                  <input
                    id={`ai-p-${item.id}`}
                    className="input mono"
                    style={{
                      minHeight: 34,
                      padding: "4px 8px",
                      fontSize: "0.84rem",
                    }}
                    type="number"
                    min="0"
                    step="any"
                    value={item.proteinStr}
                    onChange={(e) =>
                      updateItemField(item.id, "proteinStr", e.target.value)
                    }
                  />
                </div>
                <div className="field">
                  <label className="subtle-text" htmlFor={`ai-c-${item.id}`}>
                    C (g)
                  </label>
                  <input
                    id={`ai-c-${item.id}`}
                    className="input mono"
                    style={{
                      minHeight: 34,
                      padding: "4px 8px",
                      fontSize: "0.84rem",
                    }}
                    type="number"
                    min="0"
                    step="any"
                    value={item.carbsStr}
                    onChange={(e) =>
                      updateItemField(item.id, "carbsStr", e.target.value)
                    }
                  />
                </div>
                <div className="field">
                  <label className="subtle-text" htmlFor={`ai-f-${item.id}`}>
                    F (g)
                  </label>
                  <input
                    id={`ai-f-${item.id}`}
                    className="input mono"
                    style={{
                      minHeight: 34,
                      padding: "4px 8px",
                      fontSize: "0.84rem",
                    }}
                    type="number"
                    min="0"
                    step="any"
                    value={item.fatStr}
                    onChange={(e) =>
                      updateItemField(item.id, "fatStr", e.target.value)
                    }
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: "0.84rem",
            color: "var(--text-muted)",
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={saveToFoods}
            onChange={(e) => setSaveToFoods(e.target.checked)}
          />
          Save items to local Foods cache for future instant search
        </label>

        <div
          className="card card-compact row-between"
          style={{ background: "var(--surface-muted)" }}
        >
          <span className="muted-text" style={{ fontWeight: 600 }}>
            Total ({items.length} item{items.length > 1 ? "s" : ""})
          </span>
          <span className="mono" style={{ fontSize: "0.88rem", fontWeight: 700 }}>
            {Math.round(totalKcal)} kcal · {totalP}P / {totalC}C / {totalF}F
          </span>
        </div>

        {error && (
          <div className="alert-box alert-danger" role="alert">
            {error}
          </div>
        )}

        <button
          id="ai-confirm-log-btn"
          type="button"
          className="btn btn-primary"
          disabled={saving}
          onClick={handleConfirmLog}
        >
          {saving ? (
            <>
              <Loader2 size={17} className="spinner" /> Logging...
            </>
          ) : (
            `Log ${items.length} Item${items.length > 1 ? "s" : ""}`
          )}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleAnalyze} className="field" style={{ gap: 14 }}>
      <div className="field">
        <label className="field-label" htmlFor="ai-meal-text">
          Describe meal, exclusions, or portions
        </label>
        <textarea
          id="ai-meal-text"
          className="textarea"
          placeholder='e.g. "2 scrambled eggs no butter, 1 slice sourdough toast, and 1/8 of the pot of turkey chili"'
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>

      <div className="field">
        <span className="field-label">Optional plate or kitchen-scale photo</span>
        {imageData ? (
          <div
            style={{
              position: "relative",
              borderRadius: "var(--radius-md)",
              overflow: "hidden",
              border: "1px solid var(--border)",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageData.previewUrl}
              alt="Meal preview"
              style={{
                width: "100%",
                maxHeight: 200,
                objectFit: "cover",
                display: "block",
              }}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => setImageData(null)}
              aria-label="Remove photo"
              style={{ position: "absolute", top: 8, right: 8 }}
            >
              <X size={16} />
            </button>
          </div>
        ) : (
          <label
            htmlFor="ai-photo-input"
            className="btn file-upload-btn"
            style={{ justifyContent: "center", borderStyle: "dashed" }}
          >
            <Camera size={17} /> Attach Meal or Scale Photo
            <input
              id="ai-photo-input"
              className="sr-only"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
            />
          </label>
        )}
      </div>

      {unconfigured && (
        <div className="alert-box alert-warning" role="status">
          <div>
            <strong>Gemini API key not configured.</strong> Set{" "}
            <code className="mono">GEMINI_API_KEY</code> in{" "}
            <code className="mono">.env.local</code> on the server to enable AI
            photo &amp; natural-language meal parsing. Search, Barcode, Recipes,
            and Quick Add work without it.
          </div>
        </div>
      )}

      {error && (
        <div className="alert-box alert-danger" role="alert">
          {error}
        </div>
      )}

      <button
        id="ai-analyze-submit"
        type="submit"
        className="btn btn-primary"
        disabled={analyzing}
      >
        {analyzing ? (
          <>
            <Loader2 size={17} className="spinner" /> Analyzing with Gemini...
          </>
        ) : (
          <>
            <Sparkles size={17} /> Analyze Meal
          </>
        )}
      </button>
    </form>
  );
}
