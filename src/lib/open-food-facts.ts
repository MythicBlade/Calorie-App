import { UpstreamApiError } from "./api-utils";
import { clamp, normalizeBarcode, round1 } from "./nutrition";
import type { ParsedExternalFood } from "./usda";

export interface OffApiPayload {
  status?: number;
  code?: string;
  product?: {
    product_name?: string;
    product_name_en?: string;
    brands?: string;
    serving_size?: string;
    serving_quantity?: number | string;
    serving_quantity_unit?: string;
    nutriments?: Record<string, unknown>;
  };
}

function toNum(v: unknown): number | null {
  if (typeof v === "number") {
    return Number.isFinite(v) ? v : null;
  }
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function convertUnitToGrams(value: number, unitRaw: string): number | null {
  const unit = unitRaw.trim().toLowerCase();
  let grams = value;
  if (unit === "kg" || unit === "l") {
    grams = value * 1000;
  } else if (unit === "oz") {
    grams = value * 28.3495;
  } else if (!["g", "gr", "grm", "ml", ""].includes(unit)) {
    return null;
  }
  if (!Number.isFinite(grams) || grams <= 0 || grams > 10000) return null;
  const rounded = round1(grams);
  return rounded >= 0.1 ? rounded : null;
}

function matchServingWeight(text: string): number | null {
  const match = /(\d+(?:[.,]\d+)?)\s*(grm|gr|g|ml|oz|kg|l)\b/i.exec(text);
  if (!match) return null;
  const val = Number(match[1].replace(",", "."));
  if (!Number.isFinite(val)) return null;
  return convertUnitToGrams(val, match[2]);
}

function extractOffServingGrams(
  servingQuantity: unknown,
  servingQuantityUnit: unknown,
  servingSize: unknown
): { grams: number; label: string } {
  const labelRaw =
    typeof servingSize === "string" && servingSize.trim()
      ? servingSize.trim().slice(0, 80)
      : null;

  const qty = toNum(servingQuantity);
  if (qty !== null && qty > 0) {
    const unitStr =
      typeof servingQuantityUnit === "string" ? servingQuantityUnit : "g";
    const grams = convertUnitToGrams(qty, unitStr);
    if (grams !== null) {
      return {
        grams,
        label: labelRaw || `${grams}g serving`,
      };
    }
  }

  if (typeof servingSize === "string" && servingSize.trim()) {
    // Prefer parenthesized serving weight (e.g. "16g protein (60g bar)")
    const paren = /\(([^)]+)\)/.exec(servingSize);
    if (paren) {
      const parenGrams = matchServingWeight(paren[1]);
      if (parenGrams !== null) {
        return {
          grams: parenGrams,
          label: labelRaw || `${parenGrams}g serving`,
        };
      }
    }

    const directGrams = matchServingWeight(servingSize);
    if (directGrams !== null) {
      return {
        grams: directGrams,
        label: labelRaw || `${directGrams}g serving`,
      };
    }
  }

  return { grams: 100, label: labelRaw || "100g" };
}

export function parseOffProduct(
  barcode: string,
  payload: OffApiPayload
): ParsedExternalFood | null {
  const cleanCode = normalizeBarcode(barcode);
  if (!cleanCode || !payload || payload.status === 0 || !payload.product) {
    return null;
  }

  const product = payload.product;
  const name = (product.product_name || product.product_name_en || "").trim();
  if (!name) return null;

  const nutriments = product.nutriments || {};
  const protein = clamp(toNum(nutriments["proteins_100g"]) ?? 0, 0, 100);
  const carbs = clamp(toNum(nutriments["carbohydrates_100g"]) ?? 0, 0, 100);
  const fat = clamp(toNum(nutriments["fat_100g"]) ?? 0, 0, 100);
  const macroKcal = 4 * protein + 4 * carbs + 9 * fat;

  let kcal = toNum(nutriments["energy-kcal_100g"]);
  if (kcal !== null && kcal < 0) kcal = null;

  if (kcal === null) {
    const kj = toNum(nutriments["energy-kj_100g"]);
    if (kj !== null && kj >= 0) {
      kcal = kj / 4.184;
    }
  }

  if (kcal === null) {
    const energy = toNum(nutriments["energy_100g"]);
    if (energy !== null && energy >= 0) {
      const energyUnit = String(nutriments["energy_unit"] ?? "")
        .trim()
        .toLowerCase();
      if (energyUnit === "kcal") {
        if (macroKcal > 0) {
          const asKcalDiff = Math.abs(energy - macroKcal);
          const fromKjDiff = Math.abs(energy / 4.184 - macroKcal);
          kcal = asKcalDiff <= fromKjDiff ? energy : energy / 4.184;
        } else {
          kcal = energy;
        }
      } else {
        kcal = energy / 4.184;
      }
    }
  }

  if (kcal === null) {
    if (macroKcal <= 0) {
      return null;
    }
    kcal = macroKcal;
  }

  const serving = extractOffServingGrams(
    product.serving_quantity,
    product.serving_quantity_unit,
    product.serving_size
  );

  const rawBrand =
    typeof product.brands === "string" && product.brands.trim()
      ? product.brands.split(",")[0].trim()
      : "";
  const cleanBrand = rawBrand ? rawBrand.slice(0, 120) : null;

  return {
    name: name.slice(0, 200),
    brand: cleanBrand,
    barcode: cleanCode.slice(0, 64),
    external_id: `off:${cleanCode}`.slice(0, 120),
    source: "off",
    serving_grams: clamp(serving.grams, 0.1, 10000),
    serving_label: serving.label,
    kcal_per_100g: Math.round(clamp(kcal, 0, 2000)),
    protein_per_100g: round1(protein),
    carbs_per_100g: round1(carbs),
    fat_per_100g: round1(fat),
  };
}

export async function lookupOpenFoodFactsBarcode(
  barcode: string
): Promise<ParsedExternalFood | null> {
  const cleanCode = normalizeBarcode(barcode);
  if (!cleanCode) return null;

  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
    cleanCode
  )}?fields=product_name,product_name_en,brands,nutriments,serving_size,serving_quantity,serving_quantity_unit`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "CalorieApp/1.0 (https://github.com/MythicBlade/Calorie-App)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    throw new UpstreamApiError(
      isTimeout
        ? "Open Food Facts lookup timed out."
        : "Could not reach Open Food Facts.",
      isTimeout ? 504 : 502,
      "OFF_UNREACHABLE"
    );
  }

  if (res.status === 404) {
    return null;
  }
  if (res.status === 429) {
    throw new UpstreamApiError(
      "Open Food Facts rate limit exceeded.",
      429,
      "OFF_RATE_LIMITED"
    );
  }
  if (!res.ok) {
    throw new UpstreamApiError(
      `Open Food Facts returned ${res.status}.`,
      res.status >= 500 ? 502 : res.status,
      "OFF_ERROR"
    );
  }

  const payload = (await res.json()) as OffApiPayload;
  return parseOffProduct(cleanCode, payload);
}
