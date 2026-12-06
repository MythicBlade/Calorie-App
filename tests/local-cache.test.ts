// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bumpLocalFoodUsage,
  clearLocalCache,
  deleteLocalRecipe,
  getAllCachedRecipes,
  getLocalFoodByBarcode,
  putLocalFood,
  putLocalRecipe,
  resetLocalCacheConnectionForTests,
  searchLocalFoods,
  syncLocalCacheFromServer,
} from "@/lib/local-cache";
import type { FoodRecord, RecipeRecord } from "@/lib/types";

function makeFood(overrides: Partial<FoodRecord> = {}): FoodRecord {
  return {
    id: "f-1",
    user_id: "default-user",
    name: "Oats",
    brand: "Quaker",
    barcode: null,
    external_id: null,
    source: "custom",
    recipe_id: null,
    serving_grams: 80,
    serving_label: "1 cup",
    kcal_per_100g: 379,
    protein_per_100g: 13.2,
    carbs_per_100g: 67.7,
    fat_per_100g: 6.5,
    use_count: 0,
    last_used_at: null,
    created_at: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRecipe(overrides: Partial<RecipeRecord> = {}): RecipeRecord {
  return {
    id: "r-1",
    user_id: "default-user",
    name: "Chili",
    total_cooked_grams: 1000,
    total_servings: 4,
    ingredients: [
      { name: "Turkey", grams: 500, kcal: 750, protein_g: 100, carbs_g: 0, fat_g: 35 },
    ],
    total_kcal: 750,
    total_protein_g: 100,
    total_carbs_g: 0,
    total_fat_g: 35,
    food_id: "f-rec-1",
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("IndexedDB local-cache", () => {
  beforeEach(async () => {
    await clearLocalCache();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await resetLocalCacheConnectionForTests();
  });

  it("ranks prefix matches & usage frequency, filters modes, and matches barcodes case-insensitively", async () => {
    await putLocalFood(makeFood({ id: "f-1", name: "Apple Pie", use_count: 5 }));
    await putLocalFood(makeFood({ id: "f-2", name: "Green Apple", use_count: 10 }));
    await putLocalFood(
      makeFood({
        id: "f-3",
        name: "Bar Item",
        barcode: "ABC12345",
        use_count: 1,
      })
    );
    await putLocalFood(
      makeFood({
        id: "f-rec",
        name: "Chili",
        source: "recipe",
        recipe_id: "r-1",
        use_count: 0,
      })
    );

    const appleHits = await searchLocalFoods("apple", "all");
    expect(appleHits.map((f) => f.id)).toEqual(["f-1", "f-2"]);

    const frequentHits = await searchLocalFoods("", "frequent");
    expect(frequentHits.map((f) => f.id)).toEqual(["f-2", "f-1", "f-3"]);

    const recipeHits = await searchLocalFoods("", "recipes");
    expect(recipeHits.map((f) => f.id)).toEqual(["f-rec"]);

    const bcSearch = await searchLocalFoods("abc12345", "all");
    expect(bcSearch.map((f) => f.id)).toEqual(["f-3"]);

    // Normalization on lookup + punctuation-only returns null
    const bcHit = await getLocalFoodByBarcode("ABC-12345");
    expect(bcHit?.id).toBe("f-3");
    expect(await getLocalFoodByBarcode("---")).toBeNull();
  });

  it("atomically bumps usage and removes projected recipe foods via by_recipe_id index", async () => {
    await putLocalFood(makeFood({ id: "f-1", use_count: 2 }));
    await bumpLocalFoodUsage("f-1");
    const [updated] = await searchLocalFoods("Oats", "all");
    expect(updated.use_count).toBe(3);
    expect(updated.last_used_at).toBeTruthy();

    await putLocalRecipe(makeRecipe({ id: "r-1" }));
    await putLocalFood(
      makeFood({ id: "f-rec-1", name: "Chili", source: "recipe", recipe_id: "r-1" })
    );
    expect(await getAllCachedRecipes()).toHaveLength(1);

    await deleteLocalRecipe("r-1");
    expect(await getAllCachedRecipes()).toHaveLength(0);
    expect(await searchLocalFoods("Chili", "recipes")).toHaveLength(0);
  });

  it("prevents stale in-flight syncLocalCacheFromServer from resurrecting cleared cache", async () => {
    let resolveFetch!: (val: Response) => void;
    const pendingFetch = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });

    vi.spyOn(globalThis, "fetch").mockReturnValueOnce(pendingFetch);

    const syncPromise = syncLocalCacheFromServer();
    // User clears all data while initial cache sync is still awaiting server response
    await clearLocalCache();

    resolveFetch(
      new Response(
        JSON.stringify({
          foods: [makeFood({ id: "stale-food", name: "Stale Food" })],
          recipes: [],
        }),
        { status: 200 }
      )
    );
    await syncPromise;

    const remaining = await searchLocalFoods("", "all");
    expect(remaining).toHaveLength(0);
  });
});
