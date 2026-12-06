"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChefHat, Globe, Loader2, Pencil, Plus, Search } from "lucide-react";
import { apiFetch, UnauthorizedError } from "@/lib/api-client";
import { getLocalToday } from "@/lib/date";
import {
  bumpLocalFoodUsage,
  getAllCachedRecipes,
  putLocalFood,
  searchLocalFoods,
  syncLocalCacheFromServer,
} from "@/lib/local-cache";
import { scalePer100g } from "@/lib/nutrition";
import type { FoodRecord, RecipeRecord } from "@/lib/types";
import type { ParsedExternalFood } from "@/lib/usda";
import { useAppContext } from "../AppContext";
import { PortionLogger } from "./PortionLogger";
import { RecipeBuilder } from "./RecipeBuilder";

type FilterMode = "all" | "frequent" | "recipes";

interface SearchTabProps {
  onDone: () => void;
}

type SearchItem =
  | { kind: "local"; food: FoodRecord }
  | { kind: "usda"; food: ParsedExternalFood };

export function SearchTab({ onDone }: SearchTabProps) {
  const { activeDate, notifyDataChanged, setPasscodeLocked } = useAppContext();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [localResults, setLocalResults] = useState<FoodRecord[]>([]);
  const [recipesById, setRecipesById] = useState<Map<string, RecipeRecord>>(
    new Map()
  );
  const [usdaResults, setUsdaResults] = useState<ParsedExternalFood[]>([]);
  const [searchingUsda, setSearchingUsda] = useState(false);
  const [usdaSearchedFor, setUsdaSearchedFor] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [portionGrams, setPortionGrams] = useState("100");
  const [loggingKey, setLoggingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const usdaAbortRef = useRef<AbortController | null>(null);

  const [builderMode, setBuilderMode] = useState<
    | { open: false }
    | { open: true; recipe: RecipeRecord | null }
  >({ open: false });

  useEffect(() => {
    return () => {
      usdaAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    void refreshNonce;
    if (builderMode.open) return;
    let cancelled = false;

    async function loadLocal() {
      try {
        const [hits, recipes] = await Promise.all([
          searchLocalFoods(query, filter, 60),
          getAllCachedRecipes(),
        ]);
        if (cancelled) return;
        setLocalResults(hits);
        setRecipesById(new Map(recipes.map((r) => [r.id, r])));

        if (hits.length === 0 && !query.trim() && filter === "all") {
          const bundle = await syncLocalCacheFromServer().catch(() => null);
          if (!cancelled && bundle && bundle.foods.length > 0) {
            const reHits = await searchLocalFoods(query, filter, 60);
            if (!cancelled) {
              setLocalResults(reHits);
              setRecipesById(new Map(bundle.recipes.map((r) => [r.id, r])));
            }
          }
        }
      } catch {
        // ignore IndexedDB read errors
      }
    }

    void loadLocal();
    return () => {
      cancelled = true;
    };
  }, [query, filter, builderMode.open, refreshNonce]);

  const handleUsdaSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = query.trim();
    if (q.length < 2) {
      setError("Enter at least 2 characters to search USDA FoodData Central.");
      return;
    }

    usdaAbortRef.current?.abort();
    const controller = new AbortController();
    usdaAbortRef.current = controller;

    setError(null);
    setSearchingUsda(true);
    try {
      const data = await apiFetch<{ foods?: ParsedExternalFood[] }>(
        `/api/usda/search?q=${encodeURIComponent(q)}`,
        { signal: controller.signal },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "USDA search failed.",
        }
      );
      if (controller.signal.aborted) return;

      const foods = data.foods || [];
      const existingExtIds = new Set(
        localResults.map((f) => f.external_id).filter(Boolean)
      );
      setUsdaResults(foods.filter((f) => !existingExtIds.has(f.external_id)));
      setUsdaSearchedFor(q);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "USDA search failed.");
      }
    } finally {
      if (usdaAbortRef.current === controller) {
        setSearchingUsda(false);
      }
    }
  };

  const toggleExpand = (key: string, defaultGrams: number) => {
    if (expandedKey === key) {
      setExpandedKey(null);
      return;
    }
    setExpandedKey(key);
    setPortionGrams(String(Math.round(defaultGrams * 10) / 10 || 100));
  };

  const handleLogFood = async (item: SearchItem, key: string) => {
    if (loggingKey !== null) return;
    const grams = Math.max(0.1, Number(portionGrams) || 100);
    const f = item.food;
    const scaled = scalePer100g(f, grams);

    setLoggingKey(key);
    setError(null);
    try {
      const targetDate = activeDate || getLocalToday();
      const bodyPayload =
        item.kind === "local"
          ? {
              date: targetDate,
              items: [
                {
                  food_id: item.food.id,
                  label: item.food.name,
                  grams,
                  ...scaled,
                  source: item.food.source,
                },
              ],
            }
          : {
              date: targetDate,
              items: [
                {
                  food_id: null,
                  food: item.food,
                  label: item.food.name,
                  grams,
                  ...scaled,
                  source: "usda",
                },
              ],
            };

      const data = await apiFetch<{ savedFoods?: FoodRecord[] }>(
        "/api/logs",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not log food.",
        }
      );

      if (item.kind === "local") {
        await bumpLocalFoodUsage(item.food.id).catch(() => {});
      } else if (Array.isArray(data.savedFoods)) {
        for (const sf of data.savedFoods) {
          await putLocalFood(sf).catch(() => {});
        }
      }

      notifyDataChanged();
      onDone();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Failed to log item.");
      }
    } finally {
      setLoggingKey(null);
    }
  };

  if (builderMode.open) {
    return (
      <RecipeBuilder
        initialRecipe={builderMode.recipe}
        onSaved={() => {
          setBuilderMode({ open: false });
          setFilter("recipes");
          setRefreshNonce((n) => n + 1);
        }}
        onCancel={() => setBuilderMode({ open: false })}
      />
    );
  }

  const combinedItems: SearchItem[] = [
    ...localResults.map((food): SearchItem => ({ kind: "local", food })),
    ...(filter !== "recipes"
      ? usdaResults.map((food): SearchItem => ({ kind: "usda", food }))
      : []),
  ];

  return (
    <div className="field" style={{ gap: 12 }}>
      <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="row-wrap" style={{ gap: 6 }}>
          {(["all", "frequent", "recipes"] as FilterMode[]).map((mode) => (
            <button
              key={mode}
              id={`search-filter-${mode}`}
              type="button"
              aria-pressed={filter === mode}
              className={`pill-btn ${filter === mode ? "active" : ""}`}
              onClick={() => setFilter(mode)}
            >
              {mode === "recipes" && <ChefHat size={14} />}
              {mode === "all"
                ? "All"
                : mode === "frequent"
                  ? "Frequent"
                  : "Recipes"}
            </button>
          ))}
        </div>

        <button
          id="new-recipe-btn"
          type="button"
          className="btn btn-sm"
          onClick={() => setBuilderMode({ open: true, recipe: null })}
        >
          <Plus size={14} /> New Recipe
        </button>
      </div>

      <form onSubmit={handleUsdaSearch} className="row-between" style={{ gap: 8 }}>
        <div style={{ position: "relative", flex: 1 }}>
          <Search
            size={16}
            style={{
              position: "absolute",
              left: 12,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-subtle)",
            }}
          />
          <input
            id="food-search-input"
            className="input"
            style={{ paddingLeft: 36 }}
            type="search"
            placeholder="Search local foods, recipes, or USDA..."
            aria-label="Search local foods, recipes, or USDA"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              usdaAbortRef.current?.abort();
              setSearchingUsda(false);
              setUsdaResults([]);
              setUsdaSearchedFor(null);
            }}
          />
        </div>
        {filter !== "recipes" && (
          <button
            id="usda-search-btn"
            type="submit"
            className="btn"
            disabled={searchingUsda || query.trim().length < 2}
          >
            {searchingUsda ? (
              <Loader2 size={16} className="spinner" />
            ) : (
              <Globe size={16} />
            )}
            <span>USDA</span>
          </button>
        )}
      </form>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          {error}
        </div>
      )}

      {combinedItems.length === 0 ? (
        <div
          className="card card-compact"
          style={{
            textAlign: "center",
            padding: "24px 16px",
            color: "var(--text-muted)",
          }}
        >
          {filter === "recipes" ? (
            <div className="field" style={{ alignItems: "center", gap: 10 }}>
              <span>No recipes saved yet.</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setBuilderMode({ open: true, recipe: null })}
              >
                <Plus size={14} /> Create Your First Recipe
              </button>
            </div>
          ) : query.trim().length >= 2 ? (
            <div className="field" style={{ alignItems: "center", gap: 10 }}>
              <span>No local matches for &ldquo;{query.trim()}&rdquo;.</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={searchingUsda}
                onClick={() => void handleUsdaSearch()}
              >
                {searchingUsda
                  ? "Searching USDA..."
                  : "Search USDA Foundation & SR Legacy"}
              </button>
            </div>
          ) : (
            <span>
              Your local cache will populate automatically as you log foods,
              scan barcodes, or build recipes.
            </span>
          )}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {usdaSearchedFor && usdaResults.length > 0 && (
            <div className="subtle-text">
              Showing local cache + {usdaResults.length} USDA results for &ldquo;
              {usdaSearchedFor}&rdquo;
            </div>
          )}

          {combinedItems.map((item) => {
            const f = item.food;
            const key =
              item.kind === "local"
                ? `loc-${item.food.id}`
                : `usda-${f.external_id}`;
            const isExpanded = expandedKey === key;
            const servingG = f.serving_grams || 100;
            const previewKcal = scalePer100g(f, servingG).kcal;
            const isRecipe =
              f.source === "recipe" &&
              item.kind === "local" &&
              item.food.recipe_id;
            const linkedRecipe = isRecipe
              ? recipesById.get(item.food.recipe_id!) || null
              : null;

            return (
              <div key={key} className="food-option">
                <div
                  className="row-between"
                  style={{ paddingRight: isRecipe ? 8 : 0 }}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    className="food-option-header"
                    onClick={() => toggleExpand(key, servingG)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: "0.92rem",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {f.name}
                      </div>
                      <div
                        className="subtle-text"
                        style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
                      >
                        <span>
                          {f.source === "recipe"
                            ? "Recipe"
                            : f.source === "usda"
                              ? "USDA"
                              : f.source === "off"
                                ? "Barcode"
                                : f.source === "ai"
                                  ? "AI"
                                  : "Custom"}
                        </span>
                        {f.brand && f.brand !== "Recipe" && (
                          <span>· {f.brand}</span>
                        )}
                        <span>· {f.serving_label || `${servingG}g`}</span>
                      </div>
                    </div>
                    <div
                      className="mono"
                      style={{
                        fontWeight: 700,
                        fontSize: "0.9rem",
                        flexShrink: 0,
                      }}
                    >
                      {previewKcal} kcal
                    </div>
                  </button>

                  {linkedRecipe && (
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 34, height: 34, flexShrink: 0 }}
                      onClick={() =>
                        setBuilderMode({ open: true, recipe: linkedRecipe })
                      }
                      aria-label={`Edit recipe ${f.name}`}
                    >
                      <Pencil size={14} />
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <div className="food-option-expand">
                    <PortionLogger
                      food={f}
                      portionGrams={portionGrams}
                      onPortionChange={setPortionGrams}
                      onLog={() => void handleLogFood(item, key)}
                      disabled={loggingKey !== null}
                      logging={loggingKey === key}
                      include100gPreset
                      inputId={`grams-${key}`}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
