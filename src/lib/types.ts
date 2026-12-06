import { z } from "zod";
import { isValidYmd } from "./date";

export const YmdSchema = z.string().refine(isValidYmd, {
  message: "Must be a valid YYYY-MM-DD date (1970-2100)",
});

const IdSchema = z.string().trim().min(1).max(128);
const IsoDatetimeSchema = z
  .string()
  .trim()
  .min(10)
  .max(64)
  .refine((s) => !Number.isNaN(Date.parse(s)), {
    message: "Must be a valid ISO datetime string",
  });

export const FoodSourceSchema = z.enum([
  "usda",
  "off",
  "custom",
  "ai",
  "recipe",
]);
export type FoodSource = z.infer<typeof FoodSourceSchema>;

export const GoalTypeSchema = z.enum(["lose", "maintain", "gain"]);
export type GoalType = z.infer<typeof GoalTypeSchema>;

export const WeightUnitSchema = z.enum(["lbs", "kg"]);
export type WeightUnit = z.infer<typeof WeightUnitSchema>;

export interface FoodRecord {
  id: string;
  user_id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  external_id: string | null;
  source: FoodSource;
  recipe_id: string | null;
  serving_grams: number;
  serving_label: string | null;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
  use_count: number;
  last_used_at: string | null;
  created_at: string;
}

export const CreateFoodInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  brand: z.string().trim().max(120).nullable().optional(),
  barcode: z.string().trim().max(64).nullable().optional(),
  external_id: z.string().trim().max(120).nullable().optional(),
  source: FoodSourceSchema.default("custom"),
  serving_grams: z.number().finite().positive().max(10000).default(100),
  serving_label: z.string().trim().max(80).nullable().optional(),
  kcal_per_100g: z.number().finite().min(0).max(2000),
  protein_per_100g: z.number().finite().min(0).max(100),
  carbs_per_100g: z.number().finite().min(0).max(100),
  fat_per_100g: z.number().finite().min(0).max(100),
});
export type CreateFoodInput = z.infer<typeof CreateFoodInputSchema>;

export interface InternalUpsertFoodInput extends CreateFoodInput {
  id?: string;
  recipe_id?: string | null;
}

export const RecipeIngredientSchema = z.object({
  id: IdSchema.optional(),
  food_id: IdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(200),
  grams: z.number().finite().positive().max(20000),
  kcal: z.number().finite().min(0).max(50000),
  protein_g: z.number().finite().min(0).max(5000),
  carbs_g: z.number().finite().min(0).max(5000),
  fat_g: z.number().finite().min(0).max(5000),
});
export type RecipeIngredient = z.infer<typeof RecipeIngredientSchema>;

export interface RecipeRecord {
  id: string;
  user_id: string;
  name: string;
  total_cooked_grams: number;
  total_servings: number;
  ingredients: RecipeIngredient[];
  total_kcal: number;
  total_protein_g: number;
  total_carbs_g: number;
  total_fat_g: number;
  food_id: string | null;
  created_at: string;
  updated_at: string;
}

export const CreateRecipeInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  total_cooked_grams: z.number().finite().min(1).max(50000),
  total_servings: z.number().finite().min(0.25).max(200).default(1),
  ingredients: z.array(RecipeIngredientSchema).min(1).max(100),
});
export type CreateRecipeInput = z.infer<typeof CreateRecipeInputSchema>;

export interface FoodLogRecord {
  id: string;
  user_id: string;
  date: string;
  logged_at: string;
  food_id: string | null;
  label: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  source: string;
}

export const LogItemInputSchema = z.object({
  food_id: IdSchema.nullable().optional(),
  food: CreateFoodInputSchema.optional(),
  save_to_foods: z.boolean().optional(),
  label: z.string().trim().min(1).max(220),
  grams: z.number().finite().min(0).max(20000),
  kcal: z.number().finite().min(0).max(20000),
  protein_g: z.number().finite().min(0).max(2000).default(0),
  carbs_g: z.number().finite().min(0).max(2000).default(0),
  fat_g: z.number().finite().min(0).max(2000).default(0),
  source: z.string().trim().max(32).default("custom"),
});

export const CreateFoodLogsRequestSchema = z.object({
  date: YmdSchema,
  logged_at: IsoDatetimeSchema.optional(),
  items: z.array(LogItemInputSchema).min(1).max(50),
});

export const UpdateFoodLogSchema = z.object({
  label: z.string().trim().min(1).max(220).optional(),
  grams: z.number().finite().min(0).max(20000).optional(),
  kcal: z.number().finite().min(0).max(20000).optional(),
  protein_g: z.number().finite().min(0).max(2000).optional(),
  carbs_g: z.number().finite().min(0).max(2000).optional(),
  fat_g: z.number().finite().min(0).max(2000).optional(),
});

export interface WeightLogRecord {
  user_id: string;
  date: string;
  scale_weight_lbs: number;
  trend_weight_lbs: number;
  updated_at: string;
}

export const UpsertWeightInputSchema = z.object({
  date: YmdSchema,
  scale_weight: z.number().finite().positive().max(1500),
  unit: WeightUnitSchema.default("lbs"),
});

export interface DayMetaRecord {
  user_id: string;
  date: string;
  is_fasting: boolean;
  notes: string | null;
}

export const DayMetaInputSchema = z.object({
  date: YmdSchema,
  is_fasting: z.boolean(),
  notes: z.string().max(500).nullable().optional(),
});

export interface UserSettings {
  user_id: string;
  onboarding_completed: boolean;
  goal_type: GoalType;
  weekly_rate_lbs: number;
  goal_weight_lbs: number | null;
  protein_target_g: number;
  carb_fat_ratio: number;
  current_tdee_kcal: number;
  initial_tdee_kcal: number;
  daily_kcal_target: number;
  min_kcal_floor: number;
  weight_unit: WeightUnit;
  last_checkin_date: string | null;
  tdee_start_date: string | null;
  updated_at: string;
}

export const UpdateSettingsSchema = z
  .object({
    onboarding_completed: z.boolean().optional(),
    goal_type: GoalTypeSchema.optional(),
    weekly_rate_lbs: z.number().finite().min(-3).max(2.5).optional(),
    goal_weight_lbs: z.number().finite().positive().max(1000).nullable().optional(),
    protein_target_g: z.number().finite().min(30).max(500).optional(),
    carb_fat_ratio: z.number().finite().min(0.1).max(0.9).optional(),
    initial_tdee_kcal: z.number().finite().min(800).max(6500).optional(),
    current_tdee_kcal: z.number().finite().min(800).max(6500).optional(),
    daily_kcal_target: z.number().finite().min(800).max(8000).optional(),
    min_kcal_floor: z.number().finite().min(800).max(3000).optional(),
    weight_unit: WeightUnitSchema.optional(),
    initial_weight_lbs: z.number().finite().positive().max(1500).optional(),
    initial_weight_date: YmdSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.goal_type === "lose" && val.weekly_rate_lbs !== undefined && val.weekly_rate_lbs > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["weekly_rate_lbs"],
        message: "weekly_rate_lbs must be <= 0 when goal_type is 'lose'",
      });
    }
    if (val.goal_type === "gain" && val.weekly_rate_lbs !== undefined && val.weekly_rate_lbs < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["weekly_rate_lbs"],
        message: "weekly_rate_lbs must be >= 0 when goal_type is 'gain'",
      });
    }
    if (
      val.goal_type === "maintain" &&
      val.weekly_rate_lbs !== undefined &&
      val.weekly_rate_lbs !== 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["weekly_rate_lbs"],
        message: "weekly_rate_lbs must be 0 when goal_type is 'maintain'",
      });
    }
  });

export interface CheckinHistoryRecord {
  id: string;
  user_id: string;
  checkin_date: string;
  previous_tdee_kcal: number;
  new_tdee_kcal: number;
  previous_target_kcal: number;
  proposed_target_kcal: number;
  accepted_target_kcal: number | null;
  status: "accepted" | "dismissed";
  created_at: string;
}

export interface MacroTargets {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export interface TrendPoint {
  date: string;
  scale_weight_lbs: number | null;
  trend_weight_lbs: number;
}

export interface ComplianceStatus {
  loggedCalorieDays: number;
  requiredCalorieDays: number;
  weightDays: number;
  requiredWeightDays: number;
  isCompliant: boolean;
}

export interface CheckinProposal {
  due: boolean;
  eligible: boolean;
  minSpanMet: boolean;
  daysSinceCheckin: number | null;
  daysUntilNext: number;
  compliance: ComplianceStatus;
  previousTargetKcal: number;
  uncappedTargetKcal: number;
  proposedTargetKcal: number;
  deltaKcal: number;
  wasCapped: boolean;
  estimatedTdeeKcal: number;
  proposedMacros: MacroTargets;
}

export interface AdaptiveEngineResult {
  asOfDate: string;
  estimatedTdeeKcal: number;
  latestRawTdeeKcal: number | null;
  latestScaleWeightLbs: number | null;
  latestTrendWeightLbs: number | null;
  rollingAvgIntakeKcal: number | null;
  rollingTrendDeltaLbs: number | null;
  rollingWindowDays: number;
  compliance: ComplianceStatus;
  trendSeries: TrendPoint[];
  checkinProposal: CheckinProposal;
}

export const ConfidenceSchema = z.enum(["low", "medium", "high"]);

export const AiRecognizedItemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  estimated_grams: z.number().finite().min(0).max(20000),
  kcal: z.number().finite().min(0).max(20000),
  protein_g: z.number().finite().min(0).max(2000),
  carbs_g: z.number().finite().min(0).max(2000),
  fat_g: z.number().finite().min(0).max(2000),
  confidence: ConfidenceSchema,
});
export type AiRecognizedItem = z.infer<typeof AiRecognizedItemSchema>;

export const AiAnalyzeResponseSchema = z.object({
  items: z.array(AiRecognizedItemSchema).max(50),
});
export type AiAnalyzeResponse = z.infer<typeof AiAnalyzeResponseSchema>;

export const AiLabelParseResponseSchema = z.object({
  name: z.string().trim().min(1).max(200),
  brand: z.string().trim().max(120).nullable(),
  serving_grams: z.number().finite().positive().max(10000),
  serving_label: z.string().trim().max(80).nullable(),
  kcal_per_100g: z.number().finite().min(0).max(2000),
  protein_per_100g: z.number().finite().min(0).max(100),
  carbs_per_100g: z.number().finite().min(0).max(100),
  fat_per_100g: z.number().finite().min(0).max(100),
  confidence: ConfidenceSchema,
});
export type AiLabelParseResponse = z.infer<typeof AiLabelParseResponseSchema>;

export const AiRecipeParseResponseSchema = z.object({
  suggested_name: z.string().trim().min(1).max(200),
  estimated_cooked_grams: z.number().finite().min(1).max(50000),
  ingredients: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        grams: z.number().finite().positive().max(20000),
        kcal: z.number().finite().min(0).max(50000),
        protein_g: z.number().finite().min(0).max(5000),
        carbs_g: z.number().finite().min(0).max(5000),
        fat_g: z.number().finite().min(0).max(5000),
      })
    )
    .max(100),
});
export type AiRecipeParseResponse = z.infer<typeof AiRecipeParseResponseSchema>;
