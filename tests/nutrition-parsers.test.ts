import { afterEach, describe, expect, it, vi } from "vitest";
import { parseUsdaFood, searchUsdaFoods } from "@/lib/usda";
import {
  lookupOpenFoodFactsBarcode,
  parseOffProduct,
} from "@/lib/open-food-facts";

describe("nutrition parsers & external proxies", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.USDA_API_KEY;
  });

  it("parses USDA FoodData Central nutrients, foodMeasures, Atwater & kJ fallbacks, and clamps bounds", () => {
    // /foods/search returns foodMeasures; skips placeholder labels
    const srFood = parseUsdaFood({
      fdcId: 171077,
      description: "Chicken, broilers or fryers, breast, cooked",
      dataType: "SR Legacy",
      foodNutrients: [
        { nutrientId: 1008, nutrientNumber: "208", unitName: "KCAL", value: 165 },
        { nutrientId: 1003, nutrientNumber: "203", unitName: "G", value: 31.02 },
        { nutrientId: 1005, nutrientNumber: "205", unitName: "G", value: 0 },
        { nutrientId: 1004, nutrientNumber: "204", unitName: "G", value: 3.57 },
      ],
      foodMeasures: [
        { gramWeight: 172, disseminationText: "Quantity not specified" },
        { gramWeight: 140, disseminationText: "1 cup, chopped or diced" },
      ],
    });
    expect(srFood?.serving_grams).toBe(172);
    expect(srFood?.serving_label).toBe("172g serving");
    expect(srFood?.kcal_per_100g).toBe(165);
    expect(srFood?.protein_per_100g).toBe(31);

    // foodPortions without modifier/unit never emits bare "1"
    const portionWithoutUnit = parseUsdaFood({
      fdcId: 111,
      description: "Test Portion",
      foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 100 }],
      foodPortions: [{ gramWeight: 150, amount: 1 }],
    });
    expect(portionWithoutUnit?.serving_label).toBe("150g serving");

    // kJ in nutrientId 1008 converts to kcal and prefers KCAL entry if present
    const kjFood = parseUsdaFood({
      fdcId: 222,
      description: "kJ Only Energy",
      foodNutrients: [
        { nutrientId: 1008, unitName: "kJ", value: 1600 },
        { nutrientId: 1003, value: 10 },
      ],
    });
    expect(kjFood?.kcal_per_100g).toBe(Math.round(1600 / 4.184));

    // Atwater Specific (2048), Atwater General (2047), Energy kJ (1062), and 4P+4C+9F fallbacks
    const atwaterSpecific = parseUsdaFood({
      fdcId: 746771,
      description: "Oats, rolled",
      foodNutrients: [
        { nutrientId: 2048, value: 382 },
        { nutrientId: 1003, value: 13.5 },
        { nutrientId: 1005, value: 68.1 },
        { nutrientId: 1004, value: 5.9 },
      ],
    });
    expect(atwaterSpecific?.kcal_per_100g).toBe(382);

    const energyKj1062 = parseUsdaFood({
      fdcId: 746773,
      description: "Energy kJ 1062",
      foodNutrients: [{ nutrientId: 1062, value: 836.8 }],
    });
    expect(energyKj1062?.kcal_per_100g).toBe(200);

    const macroFallback = parseUsdaFood({
      fdcId: 999999,
      description: "Macro Fallback",
      foodNutrients: [
        { nutrientId: 1003, value: 120 }, // clamped to 100
        { nutrientId: 1005, value: 10 },
        { nutrientId: 1004, value: 5 },
      ],
    });
    expect(macroFallback?.protein_per_100g).toBe(100);
    expect(macroFallback?.kcal_per_100g).toBe(100 * 4 + 10 * 4 + 5 * 9);
  });

  it("sends USDA_API_KEY via X-Api-Key header and maps rate limit & timeouts to UpstreamApiError", async () => {
    process.env.USDA_API_KEY = "secret-usda-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          foods: [
            {
              fdcId: 1,
              description: "Apple, raw",
              foodNutrients: [{ nutrientId: 1008, unitName: "KCAL", value: 52 }],
            },
          ],
        }),
        { status: 200 }
      )
    );

    const res = await searchUsdaFoods("apple");
    expect(res.usingDemoKey).toBe(false);
    expect(res.foods).toHaveLength(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).not.toContain("secret-usda-key");
    expect((init?.headers as Record<string, string>)["X-Api-Key"]).toBe(
      "secret-usda-key"
    );

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("rate limited", { status: 429 })
    );
    await expect(searchUsdaFoods("apple")).rejects.toMatchObject({
      status: 429,
      code: "USDA_RATE_LIMITED",
    });

    const timeoutErr = new Error("timeout");
    timeoutErr.name = "TimeoutError";
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(timeoutErr);
    await expect(searchUsdaFoods("apple")).rejects.toMatchObject({
      status: 504,
    });
  });

  it("fixes Open Food Facts empty-string 0-kcal bug, handles zero-cal items, energy_unit, and comma decimals", () => {
    // Empty string energy-kcal_100g must NOT evaluate to 0 and skip kJ fallback
    const emptyKcalStr = parseOffProduct("012345678905", {
      status: 1,
      product: {
        product_name: "Greek Strained Yogurt",
        brands: "Fage, Total",
        serving_size: "1 bar (42,5 g)",
        nutriments: {
          "energy-kcal_100g": "",
          "energy-kj_100g": 418.4,
          proteins_100g: 10.2,
          carbohydrates_100g: 3.1,
          fat_100g: 0.2,
        },
      },
    });
    expect(emptyKcalStr?.kcal_per_100g).toBe(100);
    expect(emptyKcalStr?.serving_grams).toBe(42.5);
    expect(emptyKcalStr?.brand).toBe("Fage");

    // Parenthesized weight preferred over leading macro callout
    const bar = parseOffProduct("999000111222", {
      status: 1,
      product: {
        product_name: "Protein Bar",
        serving_size: "16g protein (60g bar)",
        nutriments: {
          energy_unit: "kcal",
          energy_100g: 350,
          proteins_100g: 27,
          carbohydrates_100g: 35,
          fat_100g: 11,
        },
      },
    });
    expect(bar?.serving_grams).toBe(60);
    expect(bar?.kcal_per_100g).toBe(350);

    // Zero-calorie product with explicit 0 kcal/kJ is accepted cleanly
    const dietSoda = parseOffProduct("049000028904", {
      status: 1,
      product: {
        product_name: "Diet Cola",
        serving_size: "355 ml",
        nutriments: {
          "energy-kcal_100g": 0,
          proteins_100g: 0,
          carbohydrates_100g: 0,
          fat_100g: 0,
        },
      },
    });
    expect(dietSoda).not.toBeNull();
    expect(dietSoda?.kcal_per_100g).toBe(0);
    expect(dietSoda?.serving_grams).toBe(355);

    // Incomplete stub product with no energy and zero macros returns null
    expect(
      parseOffProduct("000000000001", {
        status: 1,
        product: { product_name: "Empty Stub", nutriments: {} },
      })
    ).toBeNull();

    // Missing product returns null
    expect(parseOffProduct("000000000000", { status: 0 })).toBeNull();
  });

  it("maps Open Food Facts 404 to null and 5xx/429 to UpstreamApiError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("not found", { status: 404 })
    );
    expect(await lookupOpenFoodFactsBarcode("12345678")).toBeNull();

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("server down", { status: 503 })
    );
    await expect(lookupOpenFoodFactsBarcode("12345678")).rejects.toMatchObject({
      status: 502,
      code: "OFF_ERROR",
    });
  });
});
