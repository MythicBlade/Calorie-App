export function round1(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 10) / 10;
}

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function normalizeBarcode(raw: string): string {
  return raw.replace(/[^0-9A-Za-z]/g, "");
}

export interface Per100gMacros {
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
}

export interface ScaledMacros {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export function scalePer100g(food: Per100gMacros, grams: number): ScaledMacros {
  const safeGrams = Number.isFinite(grams) && grams > 0 ? grams : 0;
  const factor = safeGrams / 100;
  return {
    kcal: Math.max(0, Math.round(food.kcal_per_100g * factor)),
    protein_g: Math.max(0, round1(food.protein_per_100g * factor)),
    carbs_g: Math.max(0, round1(food.carbs_per_100g * factor)),
    fat_g: Math.max(0, round1(food.fat_per_100g * factor)),
  };
}

export function scaleMacrosByRatio(
  macros: ScaledMacros,
  ratio: number
): ScaledMacros {
  const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 0;
  return {
    kcal: Math.max(0, Math.round(macros.kcal * safeRatio)),
    protein_g: Math.max(0, round1(macros.protein_g * safeRatio)),
    carbs_g: Math.max(0, round1(macros.carbs_g * safeRatio)),
    fat_g: Math.max(0, round1(macros.fat_g * safeRatio)),
  };
}
