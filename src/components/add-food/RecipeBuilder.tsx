"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Plus, ScanBarcode, Search, Sparkles, Trash2 } from "lucide-react";
import { apiFetch, UnauthorizedError } from "@/lib/api-client";
import {
  getLocalFoodByBarcode,
  putLocalFood,
  searchLocalFoods,
  syncLocalCacheFromServer,
} from "@/lib/local-cache";
import {
  normalizeBarcode,
  round1,
  scaleMacrosByRatio,
  scalePer100g,
} from "@/lib/nutrition";
import type { FoodRecord, RecipeIngredient, RecipeRecord } from "@/lib/types";
import { useAppContext } from "../AppContext";

interface RecipeBuilderProps {
  initialRecipe?: RecipeRecord | null;
  onSaved: () => void;
  onCancel: () => void;
}

export function RecipeBuilder({
  initialRecipe,
  onSaved,
  onCancel,
}: RecipeBuilderProps) {
  const { setPasscodeLocked } = useAppContext();
  const [name, setName] = useState(initialRecipe?.name || "");
  const [totalCookedGrams, setTotalCookedGrams] = useState(
    initialRecipe ? String(initialRecipe.total_cooked_grams) : ""
  );
  const [totalServings, setTotalServings] = useState(
    initialRecipe ? String(initialRecipe.total_servings) : "4"
  );
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(
    () =>
      initialRecipe?.ingredients.map((ing) => ({
        ...ing,
        id: ing.id || crypto.randomUUID(),
      })) || []
  );

  // AI paste state
  const [pasteText, setPasteText] = useState("");
  const [parsingAi, setParsingAi] = useState(false);

  // Local food & barcode picker for recipe
  const [foodQuery, setFoodQuery] = useState("");
  const [foodHits, setFoodHits] = useState<FoodRecord[]>([]);
  const [pickedFoodGrams, setPickedFoodGrams] = useState("100");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);

  // Manual ingredient add
  const [manualOpen, setManualOpen] = useState(false);
  const [mName, setMName] = useState("");
  const [mGrams, setMGrams] = useState("100");
  const [mKcal, setMKcal] = useState("");
  const [mP, setMP] = useState("0");
  const [mC, setMC] = useState("0");
  const [mF, setMF] = useState("0");

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = foodQuery.trim();
    if (!q) return;
    let cancelled = false;
    searchLocalFoods(q, "all", 6)
      .then((res) => {
        if (!cancelled) setFoodHits(res.filter((f) => f.source !== "recipe"));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [foodQuery]);

  const handleParseText = async () => {
    if (!pasteText.trim()) return;
    setParsingAi(true);
    setError(null);
    try {
      const data = await apiFetch<{
        suggested_name?: string;
        estimated_cooked_grams?: number;
        ingredients?: RecipeIngredient[];
      }>(
        "/api/ai/parse-recipe",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: pasteText.trim() }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Recipe parsing failed.",
        }
      );

      if (!name.trim() && data.suggested_name) {
        setName(data.suggested_name);
      }
      if (!totalCookedGrams && data.estimated_cooked_grams) {
        setTotalCookedGrams(String(Math.round(data.estimated_cooked_grams)));
      }
      const parsedIngs = data.ingredients || [];
      setIngredients((prev) => [
        ...prev,
        ...parsedIngs.map((ing) => ({
          ...ing,
          id: crypto.randomUUID(),
        })),
      ]);
      setPasteText("");
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Could not parse recipe.");
      }
    } finally {
      setParsingAi(false);
    }
  };

  const getSearchIngredientGrams = (): number => {
    const parsed = Number(pickedFoodGrams);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 100;
  };

  const addFoodAsIngredient = (f: FoodRecord, explicitGrams?: number) => {
    const g = explicitGrams ?? getSearchIngredientGrams();
    const scaled = scalePer100g(f, g);
    setIngredients((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        food_id: f.id,
        name: f.name,
        grams: g,
        ...scaled,
      },
    ]);
    setFoodQuery("");
    setFoodHits([]);
  };

  const handleAddBarcodeIngredient = async () => {
    const code = normalizeBarcode(barcodeInput);
    if (code.length < 4 || code.length > 64) {
      setError("Enter a valid UPC/EAN barcode to add an ingredient.");
      return;
    }
    setLookingUpBarcode(true);
    setError(null);
    try {
      let food = await getLocalFoodByBarcode(code).catch(() => null);
      if (!food) {
        const data = await apiFetch<{ food: FoodRecord }>(
          `/api/barcode/${encodeURIComponent(code)}`,
          undefined,
          {
            onUnauthorized: () => setPasscodeLocked(true),
            fallbackError: `Barcode ${code} not found.`,
          }
        );
        food = data.food;
        await putLocalFood(food).catch(() => {});
      }
      // Use the product's single-serving weight when adding via barcode
      addFoodAsIngredient(food, food.serving_grams || 100);
      setBarcodeInput("");
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Barcode lookup failed.");
      }
    } finally {
      setLookingUpBarcode(false);
    }
  };

  const addManualIngredient = () => {
    if (!mName.trim() || !mKcal.trim()) {
      setError("Enter ingredient name and calories.");
      return;
    }
    setError(null);
    setIngredients((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        food_id: null,
        name: mName.trim(),
        grams: Math.max(0.1, Number(mGrams) || 100),
        kcal: Math.max(0, Number(mKcal) || 0),
        protein_g: Math.max(0, Number(mP) || 0),
        carbs_g: Math.max(0, Number(mC) || 0),
        fat_g: Math.max(0, Number(mF) || 0),
      },
    ]);
    setMName("");
    setMGrams("100");
    setMKcal("");
    setMP("0");
    setMC("0");
    setMF("0");
    setManualOpen(false);
  };

  const updateIngredientGrams = (id: string, nextGramsRaw: string) => {
    const nextG = Number(nextGramsRaw);
    if (!Number.isFinite(nextG) || nextG <= 0) return;
    setIngredients((prev) =>
      prev.map((ing) => {
        if (ing.id !== id || ing.grams <= 0) return ing;
        const scaled = scaleMacrosByRatio(
          {
            kcal: ing.kcal,
            protein_g: ing.protein_g,
            carbs_g: ing.carbs_g,
            fat_g: ing.fat_g,
          },
          nextG / ing.grams
        );
        return { ...ing, grams: nextG, ...scaled };
      })
    );
  };

  const removeIngredient = (id?: string, idx?: number) => {
    setIngredients((prev) =>
      prev.filter((item, i) => (id ? item.id !== id : i !== idx))
    );
  };

  const totalBatchKcal = ingredients.reduce((s, i) => s + i.kcal, 0);
  const totalBatchP = round1(ingredients.reduce((s, i) => s + i.protein_g, 0));
  const totalBatchC = round1(ingredients.reduce((s, i) => s + i.carbs_g, 0));
  const totalBatchF = round1(ingredients.reduce((s, i) => s + i.fat_g, 0));
  const cookedG = Number(totalCookedGrams) || 0;

  const handleSave = async () => {
    if (saving || deleting) return;
    setError(null);
    if (!name.trim()) {
      setError("Enter a recipe name.");
      return;
    }
    if (ingredients.length === 0) {
      setError("Add at least one ingredient.");
      return;
    }
    if (cookedG < 1) {
      setError("Enter the final cooked weight (at least 1g).");
      return;
    }
    const servings = Math.max(0.25, Number(totalServings) || 1);

    setSaving(true);
    try {
      const endpoint = initialRecipe
        ? `/api/recipes/${initialRecipe.id}`
        : "/api/recipes";
      const method = initialRecipe ? "PATCH" : "POST";
      await apiFetch(
        endpoint,
        {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            total_cooked_grams: cookedG,
            total_servings: servings,
            ingredients,
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not save recipe.",
        }
      );

      await syncLocalCacheFromServer().catch(() => {});
      onSaved();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Failed to save recipe.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!initialRecipe || saving || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await apiFetch(
        `/api/recipes/${initialRecipe.id}`,
        { method: "DELETE" },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not delete recipe.",
        }
      );
      await syncLocalCacheFromServer().catch(() => {});
      onSaved();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Could not delete recipe.");
      }
    } finally {
      setDeleting(false);
    }
  };

  const previewSearchGrams = getSearchIngredientGrams();

  return (
    <div className="field" style={{ gap: 14 }}>
      <div className="row-between">
        <div className="section-title">
          {initialRecipe ? "Edit Recipe" : "New Batch Recipe"}
        </div>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Back to Search
        </button>
      </div>

      <div className="field">
        <label className="field-label" htmlFor="recipe-name">
          Recipe Name *
        </label>
        <input
          id="recipe-name"
          className="input"
          placeholder="e.g. High-Protein Turkey Chili"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div
        className="card card-compact"
        style={{
          background: "var(--surface-muted)",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <label className="field-label" htmlFor="recipe-paste-ai">
          Paste ingredient list (AI parse)
        </label>
        <textarea
          id="recipe-paste-ai"
          className="textarea"
          style={{ minHeight: 68, background: "var(--surface)" }}
          placeholder="2 lbs 93% ground turkey, 1 can black beans drained, 1 jar marinara..."
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-sm"
          disabled={parsingAi || !pasteText.trim()}
          onClick={() => void handleParseText()}
        >
          {parsingAi ? (
            <>
              <Loader2 size={14} className="spinner" /> Parsing...
            </>
          ) : (
            <>
              <Sparkles size={14} /> Parse Ingredients with AI
            </>
          )}
        </button>
      </div>

      <div className="field" style={{ gap: 8 }}>
        <div className="row-between">
          <span className="field-label">Add ingredient from local foods</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setManualOpen((v) => !v)}
          >
            <Plus size={14} /> Manual Ingredient
          </button>
        </div>

        <div className="grid-2" style={{ gridTemplateColumns: "1fr 90px" }}>
          <div style={{ position: "relative" }}>
            <Search
              size={15}
              style={{
                position: "absolute",
                left: 10,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--text-subtle)",
              }}
            />
            <input
              id="recipe-food-search"
              className="input"
              style={{ paddingLeft: 32, minHeight: 38 }}
              placeholder="Search cached foods..."
              aria-label="Search cached foods for recipe"
              value={foodQuery}
              onChange={(e) => {
                const next = e.target.value;
                setFoodQuery(next);
                if (!next.trim()) setFoodHits([]);
              }}
            />
          </div>
          <input
            id="recipe-picked-grams"
            className="input mono"
            style={{ minHeight: 38 }}
            type="number"
            min="0.1"
            step="any"
            value={pickedFoodGrams}
            onChange={(e) => setPickedFoodGrams(e.target.value)}
            aria-label="Ingredient grams"
            placeholder="g"
          />
        </div>

        <div className="row-between" style={{ gap: 8 }}>
          <input
            id="recipe-barcode-input"
            className="input mono"
            style={{ minHeight: 36, fontSize: "0.85rem" }}
            type="text"
            inputMode="numeric"
            placeholder="Or add ingredient by barcode..."
            aria-label="Add ingredient by barcode"
            value={barcodeInput}
            onChange={(e) => setBarcodeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAddBarcodeIngredient();
              }
            }}
          />
          <button
            id="recipe-barcode-add-btn"
            type="button"
            className="btn btn-sm"
            disabled={lookingUpBarcode || !barcodeInput.trim()}
            onClick={() => void handleAddBarcodeIngredient()}
          >
            {lookingUpBarcode ? (
              <Loader2 size={14} className="spinner" />
            ) : (
              <ScanBarcode size={14} />
            )}
            <span>Add</span>
          </button>
        </div>

        {foodHits.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {foodHits.map((f) => (
              <button
                key={f.id}
                type="button"
                className="btn btn-sm"
                style={{ justifyContent: "space-between", fontWeight: 500 }}
                onClick={() => addFoodAsIngredient(f)}
              >
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  + {f.name} ({previewSearchGrams}g)
                </span>
                <span className="mono subtle-text">
                  {scalePer100g(f, previewSearchGrams).kcal} kcal
                </span>
              </button>
            ))}
          </div>
        )}

        {manualOpen && (
          <div className="card card-compact field" style={{ gap: 8 }}>
            <input
              id="manual-ing-name"
              className="input"
              style={{ minHeight: 36 }}
              placeholder="Ingredient name"
              aria-label="Manual ingredient name"
              value={mName}
              onChange={(e) => setMName(e.target.value)}
            />
            <div className="macro-edit-grid">
              <input
                className="input mono"
                style={{ minHeight: 34, padding: "4px 6px", fontSize: "0.82rem" }}
                type="number"
                step="any"
                placeholder="g"
                aria-label="Manual ingredient grams"
                value={mGrams}
                onChange={(e) => setMGrams(e.target.value)}
              />
              <input
                className="input mono"
                style={{ minHeight: 34, padding: "4px 6px", fontSize: "0.82rem" }}
                type="number"
                step="1"
                placeholder="kcal"
                aria-label="Manual ingredient kcal"
                value={mKcal}
                onChange={(e) => setMKcal(e.target.value)}
              />
              <input
                className="input mono"
                style={{ minHeight: 34, padding: "4px 6px", fontSize: "0.82rem" }}
                type="number"
                step="any"
                placeholder="P"
                aria-label="Manual ingredient protein"
                value={mP}
                onChange={(e) => setMP(e.target.value)}
              />
              <input
                className="input mono"
                style={{ minHeight: 34, padding: "4px 6px", fontSize: "0.82rem" }}
                type="number"
                step="any"
                placeholder="C"
                aria-label="Manual ingredient carbs"
                value={mC}
                onChange={(e) => setMC(e.target.value)}
              />
              <input
                className="input mono"
                style={{ minHeight: 34, padding: "4px 6px", fontSize: "0.82rem" }}
                type="number"
                step="any"
                placeholder="F"
                aria-label="Manual ingredient fat"
                value={mF}
                onChange={(e) => setMF(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={addManualIngredient}
            >
              Add Ingredient
            </button>
          </div>
        )}
      </div>

      {ingredients.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="field-label">
            Ingredients ({ingredients.length})
          </span>
          {ingredients.map((ing, idx) => (
            <div
              key={ing.id || idx}
              className="row-between"
              style={{
                padding: "8px 10px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--border)",
                background: "var(--surface-elevated)",
                gap: 8,
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: "0.86rem", fontWeight: 600 }}>
                  {ing.name}
                </div>
                <div className="subtle-text mono">
                  {Math.round(ing.kcal)} kcal · {ing.protein_g}P / {ing.carbs_g}
                  C / {ing.fat_g}F
                </div>
              </div>
              <input
                className="input mono"
                style={{
                  width: 74,
                  minHeight: 32,
                  padding: "2px 6px",
                  fontSize: "0.82rem",
                }}
                type="number"
                min="0.1"
                step="any"
                aria-label={`Grams for ${ing.name}`}
                defaultValue={round1(ing.grams)}
                onBlur={(e) => {
                  if (ing.id) updateIngredientGrams(ing.id, e.target.value);
                }}
              />
              <button
                type="button"
                className="icon-btn"
                style={{ width: 32, height: 32 }}
                onClick={() => removeIngredient(ing.id, idx)}
                aria-label={`Remove ${ing.name}`}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="grid-2">
        <div className="field">
          <label className="field-label" htmlFor="recipe-cooked-grams">
            Final Cooked Weight (g) *
          </label>
          <input
            id="recipe-cooked-grams"
            className="input mono"
            type="number"
            min="1"
            step="any"
            placeholder="e.g. 1600"
            value={totalCookedGrams}
            onChange={(e) => setTotalCookedGrams(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="recipe-servings">
            Total Servings
          </label>
          <input
            id="recipe-servings"
            className="input mono"
            type="number"
            min="0.25"
            step="0.25"
            value={totalServings}
            onChange={(e) => setTotalServings(e.target.value)}
          />
        </div>
      </div>

      <div
        className="card card-compact"
        style={{
          background: "var(--surface-muted)",
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div className="row-between">
          <span className="muted-text" style={{ fontWeight: 600 }}>
            Batch Total
          </span>
          <span className="mono" style={{ fontWeight: 700, fontSize: "0.86rem" }}>
            {Math.round(totalBatchKcal)} kcal · {totalBatchP}P / {totalBatchC}C /{" "}
            {totalBatchF}F
          </span>
        </div>
        {cookedG > 0 && (
          <div className="row-between subtle-text">
            <span>Per 100g cooked</span>
            <span className="mono">
              {Math.round((totalBatchKcal * 100) / cookedG)} kcal ·{" "}
              {round1((totalBatchP * 100) / cookedG)}P /{" "}
              {round1((totalBatchC * 100) / cookedG)}C /{" "}
              {round1((totalBatchF * 100) / cookedG)}F
            </span>
          </div>
        )}
      </div>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          {error}
        </div>
      )}

      <div className="row-between">
        {initialRecipe &&
          (!confirmDelete ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={saving || deleting}
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </button>
          ) : (
            <div className="row-wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={deleting}
                onClick={() => void handleDelete()}
              >
                {deleting ? "Deleting..." : "Confirm Delete"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          ))}
        <button
          id="save-recipe-btn"
          type="button"
          className="btn btn-primary"
          style={{ flex: 1 }}
          disabled={saving || deleting}
          onClick={() => void handleSave()}
        >
          {saving ? (
            <>
              <Loader2 size={17} className="spinner" /> Saving Recipe...
            </>
          ) : initialRecipe ? (
            "Save Changes"
          ) : (
            "Save Recipe"
          )}
        </button>
      </div>
    </div>
  );
}
