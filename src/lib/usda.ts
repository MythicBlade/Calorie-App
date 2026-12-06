import { UpstreamApiError } from "./api-utils";
import { clamp, round1 } from "./nutrition";

export interface UsdaFoodNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  nutrientName?: string;
  unitName?: string;
  value?: number;
  amount?: number;
}

export interface UsdaFoodPortion {
  gramWeight?: number;
  portionDescription?: string;
  modifier?: string;
  amount?: number;
  measureUnit?: { name?: string };
}

export interface UsdaFoodMeasure {
  gramWeight?: number;
  disseminationText?: string;
  modifier?: string;
}

export interface UsdaRawFood {
  fdcId: number;
  description?: string;
  brandOwner?: string;
  brandName?: string;
  dataType?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  foodNutrients?: UsdaFoodNutrient[];
  foodPortions?: UsdaFoodPortion[];
  foodMeasures?: UsdaFoodMeasure[];
}

export interface ParsedExternalFood {
  name: string;
  brand: string | null;
  barcode: string | null;
  external_id: string;
  source: "usda" | "off";
  serving_grams: number;
  serving_label: string | null;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
  data_type?: string;
}

export function isUsdaConfigured(): boolean {
  return Boolean(process.env.USDA_API_KEY?.trim());
}

function findMatchingNutrients(
  nutrients: UsdaFoodNutrient[],
  targetIds: number[],
  targetNumbers: string[]
): Array<{ val: number; unit: string }> {
  const matches: Array<{ val: number; unit: string }> = [];
  for (const n of nutrients) {
    const idMatch = n.nutrientId !== undefined && targetIds.includes(n.nutrientId);
    const numMatch =
      n.nutrientNumber !== undefined && targetNumbers.includes(n.nutrientNumber);
    if (!idMatch && !numMatch) continue;
    const val = n.value ?? n.amount;
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      matches.push({ val, unit: (n.unitName || "").trim().toUpperCase() });
    }
  }
  return matches;
}

function getMacroGramValue(
  nutrients: UsdaFoodNutrient[],
  targetIds: number[],
  targetNumbers: string[]
): number {
  const matches = findMatchingNutrients(nutrients, targetIds, targetNumbers);
  if (matches.length === 0) return 0;
  const gMatch = matches.find((m) => m.unit === "G" || m.unit === "");
  return gMatch ? gMatch.val : matches[0].val;
}

function getEnergyKcalValue(
  nutrients: UsdaFoodNutrient[],
  protein: number,
  carbs: number,
  fat: number
): number {
  const groups: Array<{ ids: number[]; nums: string[]; defaultKj: boolean }> = [
    { ids: [1008], nums: ["208"], defaultKj: false },
    { ids: [2048], nums: ["958"], defaultKj: false },
    { ids: [2047], nums: ["957"], defaultKj: false },
    { ids: [1062], nums: ["268"], defaultKj: true },
  ];

  for (const grp of groups) {
    const matches = findMatchingNutrients(nutrients, grp.ids, grp.nums);
    if (matches.length === 0) continue;

    const kcalEntry = matches.find((m) => m.unit === "KCAL");
    if (kcalEntry) return kcalEntry.val;

    const kjEntry = matches.find((m) => m.unit === "KJ");
    if (kjEntry) return kjEntry.val / 4.184;

    return grp.defaultKj ? matches[0].val / 4.184 : matches[0].val;
  }

  return 4 * protein + 4 * carbs + 9 * fat;
}

function isUsableLabel(text: string | undefined): text is string {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return lower !== "quantity not specified" && lower !== "undetermined";
}

function extractServing(raw: UsdaRawFood): { grams: number; label: string } {
  // /foods/search returns foodMeasures; /food/{id} returns foodPortions
  const measures = Array.isArray(raw.foodMeasures) ? raw.foodMeasures : [];
  for (const m of measures) {
    if (
      typeof m.gramWeight === "number" &&
      Number.isFinite(m.gramWeight) &&
      m.gramWeight >= 1 &&
      m.gramWeight <= 10000
    ) {
      const g = round1(m.gramWeight);
      if (g >= 1) {
        const desc = isUsableLabel(m.disseminationText)
          ? m.disseminationText.trim()
          : isUsableLabel(m.modifier)
            ? m.modifier.trim()
            : `${g}g serving`;
        return { grams: g, label: desc.slice(0, 80) };
      }
    }
  }

  const portions = Array.isArray(raw.foodPortions) ? raw.foodPortions : [];
  for (const p of portions) {
    if (
      typeof p.gramWeight === "number" &&
      Number.isFinite(p.gramWeight) &&
      p.gramWeight >= 1 &&
      p.gramWeight <= 10000
    ) {
      const g = round1(p.gramWeight);
      if (g >= 1) {
        const unit = isUsableLabel(p.modifier)
          ? p.modifier.trim()
          : isUsableLabel(p.measureUnit?.name)
            ? p.measureUnit.name.trim()
            : "";
        const desc = isUsableLabel(p.portionDescription)
          ? p.portionDescription.trim()
          : unit
            ? [p.amount ?? 1, unit].join(" ").trim()
            : `${g}g serving`;
        return { grams: g, label: desc.slice(0, 80) };
      }
    }
  }

  if (
    typeof raw.servingSize === "number" &&
    Number.isFinite(raw.servingSize) &&
    raw.servingSize >= 1 &&
    raw.servingSize <= 10000 &&
    (!raw.servingSizeUnit ||
      ["g", "grm"].includes(raw.servingSizeUnit.trim().toLowerCase()))
  ) {
    const g = round1(raw.servingSize);
    if (g >= 1) {
      return { grams: g, label: `${g}g serving` };
    }
  }

  return { grams: 100, label: "100g" };
}

export function parseUsdaFood(raw: UsdaRawFood): ParsedExternalFood | null {
  if (!raw || !raw.fdcId || !raw.description?.trim()) return null;

  const nutrients = Array.isArray(raw.foodNutrients) ? raw.foodNutrients : [];
  const protein = clamp(getMacroGramValue(nutrients, [1003], ["203"]), 0, 100);
  const carbs = clamp(getMacroGramValue(nutrients, [1005], ["205"]), 0, 100);
  const fat = clamp(getMacroGramValue(nutrients, [1004], ["204"]), 0, 100);
  const kcal = clamp(getEnergyKcalValue(nutrients, protein, carbs, fat), 0, 2000);

  const serving = extractServing(raw);
  const rawBrand = (raw.brandName || raw.brandOwner || "").trim();
  const brand = rawBrand ? rawBrand.slice(0, 120) : null;

  return {
    name: raw.description.trim().slice(0, 200),
    brand,
    barcode: null,
    external_id: `usda:${raw.fdcId}`.slice(0, 120),
    source: "usda",
    serving_grams: serving.grams,
    serving_label: serving.label,
    kcal_per_100g: Math.round(kcal),
    protein_per_100g: round1(protein),
    carbs_per_100g: round1(carbs),
    fat_per_100g: round1(fat),
    data_type: raw.dataType,
  };
}

export async function searchUsdaFoods(
  query: string,
  pageSize = 20
): Promise<{ foods: ParsedExternalFood[]; usingDemoKey: boolean }> {
  const apiKey = process.env.USDA_API_KEY?.trim() || "DEMO_KEY";
  const usingDemoKey = apiKey === "DEMO_KEY";

  let res: Response;
  try {
    res = await fetch("https://api.nal.usda.gov/fdc/v1/foods/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": apiKey,
      },
      body: JSON.stringify({
        query,
        dataType: ["Foundation", "SR Legacy"],
        pageSize,
        sortBy: "dataType.keyword",
        sortOrder: "asc",
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    throw new UpstreamApiError(
      isTimeout ? "USDA lookup timed out." : "Could not reach USDA FoodData Central.",
      isTimeout ? 504 : 502,
      "USDA_UNREACHABLE"
    );
  }

  if (res.status === 429) {
    throw new UpstreamApiError(
      "USDA rate limit exceeded. Add a free USDA_API_KEY or wait a moment.",
      429,
      "USDA_RATE_LIMITED"
    );
  }

  if (!res.ok) {
    throw new UpstreamApiError(
      `USDA FoodData Central returned ${res.status}.`,
      res.status >= 500 ? 502 : res.status,
      "USDA_ERROR"
    );
  }

  const data = (await res.json()) as { foods?: UsdaRawFood[] };
  const rawFoods = Array.isArray(data.foods) ? data.foods : [];
  const parsed: ParsedExternalFood[] = [];
  for (const item of rawFoods) {
    const p = parseUsdaFood(item);
    if (p) parsed.push(p);
  }

  return { foods: parsed, usingDemoKey };
}
