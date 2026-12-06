"use client";

import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { normalizeBarcode } from "./nutrition";
import type { FoodRecord, RecipeRecord } from "./types";

interface CalorieLocalDB extends DBSchema {
  foods: {
    key: string;
    value: FoodRecord;
    indexes: {
      by_barcode: string;
      by_recipe_id: string;
    };
  };
  recipes: {
    key: string;
    value: RecipeRecord;
  };
}

const DB_NAME = "calorie-app-local-cache";
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<CalorieLocalDB> | null> | null = null;
let cacheEpoch = 0;
let inFlightSync: Promise<{ foods: FoodRecord[]; recipes: RecipeRecord[] }> | null =
  null;

function getClientDb(): Promise<IDBPDatabase<CalorieLocalDB> | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = openDB<CalorieLocalDB>(DB_NAME, DB_VERSION, {
      upgrade(db, _oldVersion, _newVersion, transaction) {
        if (
          (db.objectStoreNames as unknown as DOMStringList).contains("meta")
        ) {
          db.deleteObjectStore("meta" as unknown as "foods");
        }

        if (!db.objectStoreNames.contains("foods")) {
          const foodStore = db.createObjectStore("foods", { keyPath: "id" });
          foodStore.createIndex("by_barcode", "barcode", { unique: false });
          foodStore.createIndex("by_recipe_id", "recipe_id", { unique: false });
        } else {
          const foodStore = transaction.objectStore("foods");
          if (
            (foodStore.indexNames as unknown as DOMStringList).contains(
              "by_source"
            )
          ) {
            foodStore.deleteIndex("by_source" as unknown as "by_barcode");
          }
          if (!foodStore.indexNames.contains("by_barcode")) {
            foodStore.createIndex("by_barcode", "barcode", { unique: false });
          }
          if (!foodStore.indexNames.contains("by_recipe_id")) {
            foodStore.createIndex("by_recipe_id", "recipe_id", {
              unique: false,
            });
          }
        }

        if (!db.objectStoreNames.contains("recipes")) {
          db.createObjectStore("recipes", { keyPath: "id" });
        }
      },
      blocking() {
        dbPromise = null;
      },
      terminated() {
        dbPromise = null;
      },
    }).catch(() => {
      dbPromise = null;
      return null;
    });
  }
  return dbPromise;
}

export async function resetLocalCacheConnectionForTests(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise.catch(() => null);
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
  dbPromise = null;
  inFlightSync = null;
  cacheEpoch = 0;
}

export async function syncLocalCacheFromServer(): Promise<{
  foods: FoodRecord[];
  recipes: RecipeRecord[];
}> {
  if (inFlightSync) return inFlightSync;

  const startEpoch = cacheEpoch;
  const run = (async () => {
    const res = await fetch("/api/foods/cache", { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Cache sync failed (${res.status})`);
    }
    const bundle = (await res.json()) as {
      foods: FoodRecord[];
      recipes: RecipeRecord[];
    };

    // Abort write if cache was cleared or mutated while fetch was in-flight
    if (startEpoch !== cacheEpoch) {
      return bundle;
    }

    const db = await getClientDb();
    if (db && startEpoch === cacheEpoch) {
      const tx = db.transaction(["foods", "recipes"], "readwrite");
      await tx.objectStore("foods").clear();
      for (const f of bundle.foods) {
        await tx.objectStore("foods").put(f);
      }
      await tx.objectStore("recipes").clear();
      for (const r of bundle.recipes) {
        await tx.objectStore("recipes").put(r);
      }
      await tx.done;
    }

    return bundle;
  })().finally(() => {
    inFlightSync = null;
  });

  inFlightSync = run;
  return run;
}

export async function getAllCachedRecipes(): Promise<RecipeRecord[]> {
  const db = await getClientDb();
  if (!db) return [];
  return db.getAll("recipes");
}

export async function putLocalFood(food: FoodRecord): Promise<void> {
  cacheEpoch += 1;
  const db = await getClientDb();
  if (!db) return;
  await db.put("foods", food);
}

export async function putLocalRecipe(recipe: RecipeRecord): Promise<void> {
  cacheEpoch += 1;
  const db = await getClientDb();
  if (!db) return;
  await db.put("recipes", recipe);
}

export async function deleteLocalRecipe(recipeId: string): Promise<void> {
  cacheEpoch += 1;
  const db = await getClientDb();
  if (!db) return;
  const tx = db.transaction(["recipes", "foods"], "readwrite");
  await tx.objectStore("recipes").delete(recipeId);
  const foodIndex = tx.objectStore("foods").index("by_recipe_id");
  const matchingKeys = await foodIndex.getAllKeys(recipeId);
  for (const key of matchingKeys) {
    await tx.objectStore("foods").delete(key);
  }
  await tx.done;
}

export async function bumpLocalFoodUsage(foodId: string): Promise<void> {
  cacheEpoch += 1;
  const db = await getClientDb();
  if (!db) return;
  const tx = db.transaction("foods", "readwrite");
  const store = tx.objectStore("foods");
  const existing = await store.get(foodId);
  if (existing) {
    existing.use_count = (existing.use_count || 0) + 1;
    existing.last_used_at = new Date().toISOString();
    await store.put(existing);
  }
  await tx.done;
}

export async function getLocalFoodByBarcode(
  barcode: string
): Promise<FoodRecord | null> {
  const clean = normalizeBarcode(barcode);
  if (!clean) return null;
  const db = await getClientDb();
  if (!db) return null;
  const matches = await db.getAllFromIndex("foods", "by_barcode", clean);
  return matches.length > 0 ? matches[0] : null;
}

export async function searchLocalFoods(
  query: string,
  filter: "all" | "frequent" | "recipes" = "all",
  limit = 60
): Promise<FoodRecord[]> {
  const db = await getClientDb();
  if (!db) return [];
  const all = await db.getAll("foods");
  const q = query.trim().toLowerCase();
  const qBarcode = normalizeBarcode(q).toLowerCase();

  let filtered = all;
  if (filter === "recipes") {
    filtered = filtered.filter((f) => f.source === "recipe");
  } else if (filter === "frequent") {
    filtered = filtered.filter((f) => (f.use_count || 0) > 0);
  }

  if (q) {
    filtered = filtered.filter((f) => {
      const name = f.name.toLowerCase();
      const brand = (f.brand || "").toLowerCase();
      const barcode = (f.barcode || "").toLowerCase();
      return (
        name.includes(q) ||
        brand.includes(q) ||
        (qBarcode.length > 0 && barcode === qBarcode) ||
        barcode === q
      );
    });
  }

  filtered.sort((a, b) => {
    if (q) {
      const aStarts = a.name.toLowerCase().startsWith(q) ? 1 : 0;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 1 : 0;
      if (aStarts !== bStarts) return bStarts - aStarts;
    }
    const useDiff = (b.use_count || 0) - (a.use_count || 0);
    if (useDiff !== 0) return useDiff;
    const aLast = a.last_used_at || "";
    const bLast = b.last_used_at || "";
    if (aLast !== bLast) return bLast.localeCompare(aLast);
    return b.created_at.localeCompare(a.created_at);
  });

  return filtered.slice(0, limit);
}

export async function clearLocalCache(): Promise<void> {
  cacheEpoch += 1;
  const db = await getClientDb();
  if (!db) return;
  const tx = db.transaction(["foods", "recipes"], "readwrite");
  await tx.objectStore("foods").clear();
  await tx.objectStore("recipes").clear();
  await tx.done;
}

/**
 * Compresses camera / gallery images on-device before sending base64 payloads to Gemini.
 */
export async function compressImageToBase64(
  file: File,
  maxDim = 1280,
  quality = 0.82
): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image file."));
      el.src = objectUrl;
    });

    const maxSide = Math.max(img.width, img.height);
    if (!Number.isFinite(maxSide) || img.width <= 0 || img.height <= 0) {
      throw new Error("Image has invalid or zero dimensions.");
    }

    const scale = Math.min(1, maxDim / maxSide);
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas context unavailable.");
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const mimeType = "image/jpeg";
    const dataUrl = canvas.toDataURL(mimeType, quality);
    const base64 = dataUrl.split(",")[1] || "";
    return { base64, mimeType, previewUrl: dataUrl };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
