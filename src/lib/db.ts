import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  createClient,
  type Client,
  type InStatement,
  type ResultSet,
  type Row,
  type Transaction,
} from "@libsql/client";
import { SCHEMA_STATEMENTS } from "./schema";
import { DEFAULT_USER_ID } from "./auth";
import {
  computeManualDailyTarget,
  computeTrendSeries,
  normalizeWeeklyRate,
  type DailyIntakeSample,
  type WeightSample,
} from "./adaptive-engine";
import { BadRequestError, ConflictError } from "./api-utils";
import { getLocalToday } from "./date";
import { clamp, normalizeBarcode, round1 } from "./nutrition";
import type {
  CheckinHistoryRecord,
  DayMetaRecord,
  FoodLogRecord,
  FoodRecord,
  FoodSource,
  GoalType,
  InternalUpsertFoodInput,
  RecipeIngredient,
  RecipeRecord,
  UserSettings,
  WeightLogRecord,
  WeightUnit,
} from "./types";

type SqlRunner = {
  execute(stmt: InStatement): Promise<ResultSet>;
};

let clientInstance: Client | null = null;
let readyPromise: Promise<Client> | null = null;
let overrideDatabaseUrl: string | null = null;

function resolveDatabaseUrl(): string {
  if (overrideDatabaseUrl) return overrideDatabaseUrl;
  return process.env.DATABASE_URL?.trim() || "file:./data/calorie-app.db";
}

function isLocalFileUrl(url: string): boolean {
  return (
    url.startsWith("file:") &&
    url !== "file::memory:" &&
    !url.startsWith("file::memory:")
  );
}

function ensureLocalDirForFileUrl(url: string): void {
  if (!isLocalFileUrl(url)) return;
  const withoutScheme = url.slice("file:".length);
  const resolved = path.isAbsolute(withoutScheme)
    ? withoutScheme
    : path.resolve(/*turbopackIgnore: true*/ process.cwd(), withoutScheme);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
}

export function getDb(): Client {
  if (clientInstance) return clientInstance;
  const url = resolveDatabaseUrl();
  ensureLocalDirForFileUrl(url);
  const authToken = process.env.DATABASE_AUTH_TOKEN?.trim();
  const isFile = isLocalFileUrl(url);
  clientInstance = createClient(
    authToken
      ? { url, authToken }
      : isFile
        ? { url, timeout: 5000 }
        : { url }
  );
  return clientInstance;
}

export async function resetDbForTests(url = ":memory:"): Promise<Client> {
  if (clientInstance) {
    try {
      clientInstance.close();
    } catch {
      // ignore close errors during test teardown
    }
  }
  clientInstance = null;
  readyPromise = null;
  overrideDatabaseUrl = url;
  return ensureDbReady();
}

export async function ensureDbReady(): Promise<Client> {
  if (readyPromise) return readyPromise;

  readyPromise = (async () => {
    const db = getDb();
    const url = resolveDatabaseUrl();

    if (isLocalFileUrl(url)) {
      try {
        await db.execute("PRAGMA journal_mode = WAL");
        await db.execute("PRAGMA busy_timeout = 5000");
      } catch {
        // ignore if unsupported
      }
    }

    for (const sql of SCHEMA_STATEMENTS) {
      await db.execute(sql);
    }

    await ensureUserRow(DEFAULT_USER_ID, db);
    return db;
  })().catch((err) => {
    readyPromise = null;
    if (clientInstance) {
      try {
        clientInstance.close();
      } catch {
        // ignore
      }
      clientInstance = null;
    }
    throw err;
  });

  return readyPromise;
}

export async function withWriteTransaction<T>(
  fn: (tx: Transaction, db: Client) => Promise<T>
): Promise<T> {
  const db = await ensureDbReady();
  const tx = await db.transaction("write");
  try {
    const result = await fn(tx, db);
    await tx.commit();
    return result;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore rollback failure if already rolled back
    }
    throw err;
  } finally {
    tx.close();
  }
}

export async function ensureUserRow(
  userId: string,
  runner?: SqlRunner
): Promise<void> {
  const exec = runner ?? (await ensureDbReady());
  const now = new Date().toISOString();
  await exec.execute({
    sql: `INSERT OR IGNORE INTO users (id, email, display_name, created_at)
          VALUES (?, NULL, ?, ?)`,
    args: [userId, userId === DEFAULT_USER_ID ? "Default User" : userId, now],
  });
  await exec.execute({
    sql: `INSERT OR IGNORE INTO user_settings (
            user_id, onboarding_completed, goal_type, weekly_rate_lbs,
            goal_weight_lbs, protein_target_g, carb_fat_ratio,
            current_tdee_kcal, initial_tdee_kcal, daily_kcal_target,
            min_kcal_floor, weight_unit, last_checkin_date,
            tdee_start_date, updated_at
          ) VALUES (?, 0, 'maintain', 0, NULL, 150, 0.55, 2200, 2200, 2200, 1200, 'lbs', NULL, NULL, ?)`,
    args: [userId, now],
  });
}

function rowToFood(row: Row): FoodRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    brand: row.brand !== null && row.brand !== undefined ? String(row.brand) : null,
    barcode: row.barcode !== null && row.barcode !== undefined ? String(row.barcode) : null,
    external_id:
      row.external_id !== null && row.external_id !== undefined
        ? String(row.external_id)
        : null,
    source: String(row.source) as FoodSource,
    recipe_id:
      row.recipe_id !== null && row.recipe_id !== undefined
        ? String(row.recipe_id)
        : null,
    serving_grams: Number(row.serving_grams),
    serving_label:
      row.serving_label !== null && row.serving_label !== undefined
        ? String(row.serving_label)
        : null,
    kcal_per_100g: Number(row.kcal_per_100g),
    protein_per_100g: Number(row.protein_per_100g),
    carbs_per_100g: Number(row.carbs_per_100g),
    fat_per_100g: Number(row.fat_per_100g),
    use_count: Number(row.use_count ?? 0),
    last_used_at:
      row.last_used_at !== null && row.last_used_at !== undefined
        ? String(row.last_used_at)
        : null,
    created_at: String(row.created_at),
  };
}

function rowToFoodLog(row: Row): FoodLogRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    date: String(row.date),
    logged_at: String(row.logged_at),
    food_id: row.food_id !== null && row.food_id !== undefined ? String(row.food_id) : null,
    label: String(row.label),
    grams: Number(row.grams),
    kcal: Number(row.kcal),
    protein_g: Number(row.protein_g),
    carbs_g: Number(row.carbs_g),
    fat_g: Number(row.fat_g),
    source: String(row.source),
  };
}

function rowToWeightLog(row: Row): WeightLogRecord {
  return {
    user_id: String(row.user_id),
    date: String(row.date),
    scale_weight_lbs: Number(row.scale_weight_lbs),
    trend_weight_lbs: Number(row.trend_weight_lbs),
    updated_at: String(row.updated_at),
  };
}

function rowToSettings(row: Row): UserSettings {
  return {
    user_id: String(row.user_id),
    onboarding_completed: Number(row.onboarding_completed) === 1,
    goal_type: String(row.goal_type) as GoalType,
    weekly_rate_lbs: Number(row.weekly_rate_lbs),
    goal_weight_lbs:
      row.goal_weight_lbs !== null && row.goal_weight_lbs !== undefined
        ? Number(row.goal_weight_lbs)
        : null,
    protein_target_g: Number(row.protein_target_g),
    carb_fat_ratio: Number(row.carb_fat_ratio),
    current_tdee_kcal: Number(row.current_tdee_kcal),
    initial_tdee_kcal: Number(row.initial_tdee_kcal),
    daily_kcal_target: Number(row.daily_kcal_target),
    min_kcal_floor: Number(row.min_kcal_floor),
    weight_unit: String(row.weight_unit) as WeightUnit,
    last_checkin_date:
      row.last_checkin_date !== null && row.last_checkin_date !== undefined
        ? String(row.last_checkin_date)
        : null,
    tdee_start_date:
      row.tdee_start_date !== null && row.tdee_start_date !== undefined
        ? String(row.tdee_start_date)
        : null,
    updated_at: String(row.updated_at),
  };
}

function computeRecipeTotals(ingredients: RecipeIngredient[]) {
  let kcal = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const ing of ingredients) {
    kcal += ing.kcal;
    protein += ing.protein_g;
    carbs += ing.carbs_g;
    fat += ing.fat_g;
  }
  return {
    total_kcal: Math.round(kcal),
    total_protein_g: round1(protein),
    total_carbs_g: round1(carbs),
    total_fat_g: round1(fat),
  };
}

function rowToRecipe(row: Row, foodId: string | null = null): RecipeRecord {
  let ingredients: RecipeIngredient[] = [];
  try {
    ingredients = JSON.parse(String(row.ingredients_json)) as RecipeIngredient[];
  } catch {
    ingredients = [];
  }
  const totals = computeRecipeTotals(ingredients);
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    total_cooked_grams: Number(row.total_cooked_grams),
    total_servings: Number(row.total_servings),
    ingredients,
    ...totals,
    food_id: foodId,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

async function getUserSettingsWithRunner(
  userId: string,
  runner: SqlRunner
): Promise<UserSettings> {
  const res = await runner.execute({
    sql: `SELECT * FROM user_settings WHERE user_id = ?`,
    args: [userId],
  });
  if (res.rows.length > 0) {
    return rowToSettings(res.rows[0]);
  }
  await ensureUserRow(userId, runner);
  const created = await runner.execute({
    sql: `SELECT * FROM user_settings WHERE user_id = ?`,
    args: [userId],
  });
  return rowToSettings(created.rows[0]);
}

export async function getUserSettings(userId: string): Promise<UserSettings> {
  const db = await ensureDbReady();
  return getUserSettingsWithRunner(userId, db);
}

export async function updateUserSettings(
  userId: string,
  patch: {
    onboarding_completed?: boolean;
    goal_type?: GoalType;
    weekly_rate_lbs?: number;
    goal_weight_lbs?: number | null;
    protein_target_g?: number;
    carb_fat_ratio?: number;
    initial_tdee_kcal?: number;
    current_tdee_kcal?: number;
    daily_kcal_target?: number;
    min_kcal_floor?: number;
    weight_unit?: WeightUnit;
    last_checkin_date?: string | null;
    tdee_start_date?: string | null;
    initial_weight_lbs?: number;
    initial_weight_date?: string;
  }
): Promise<UserSettings> {
  return withWriteTransaction(async (tx) => {
    const current = await getUserSettingsWithRunner(userId, tx);
    const now = new Date().toISOString();

    const nextGoalType = patch.goal_type ?? current.goal_type;
    const rawRate =
      patch.weekly_rate_lbs !== undefined
        ? patch.weekly_rate_lbs
        : current.weekly_rate_lbs;
    const nextRate = normalizeWeeklyRate(nextGoalType, rawRate);

    const nextInitialTdee = patch.initial_tdee_kcal ?? current.initial_tdee_kcal;
    const nextCurrentTdee =
      patch.current_tdee_kcal ??
      (patch.initial_tdee_kcal !== undefined
        ? patch.initial_tdee_kcal
        : current.current_tdee_kcal);
    const nextMinFloor = Math.round(patch.min_kcal_floor ?? current.min_kcal_floor);

    let nextDailyTarget = patch.daily_kcal_target ?? current.daily_kcal_target;
    if (
      patch.daily_kcal_target === undefined &&
      (patch.goal_type !== undefined ||
        patch.weekly_rate_lbs !== undefined ||
        patch.initial_tdee_kcal !== undefined ||
        patch.current_tdee_kcal !== undefined ||
        patch.min_kcal_floor !== undefined)
    ) {
      nextDailyTarget = computeManualDailyTarget(
        nextCurrentTdee,
        nextRate,
        nextMinFloor
      );
    }
    nextDailyTarget = Math.max(nextMinFloor, Math.round(nextDailyTarget));

    const nextStartDate =
      patch.tdee_start_date !== undefined
        ? patch.tdee_start_date
        : current.tdee_start_date ??
          (patch.onboarding_completed
            ? patch.initial_weight_date ?? getLocalToday()
            : null);

    await tx.execute({
      sql: `UPDATE user_settings
            SET onboarding_completed = ?,
                goal_type = ?,
                weekly_rate_lbs = ?,
                goal_weight_lbs = ?,
                protein_target_g = ?,
                carb_fat_ratio = ?,
                current_tdee_kcal = ?,
                initial_tdee_kcal = ?,
                daily_kcal_target = ?,
                min_kcal_floor = ?,
                weight_unit = ?,
                last_checkin_date = ?,
                tdee_start_date = ?,
                updated_at = ?
            WHERE user_id = ?`,
      args: [
        (patch.onboarding_completed ?? current.onboarding_completed) ? 1 : 0,
        nextGoalType,
        nextRate,
        patch.goal_weight_lbs !== undefined
          ? patch.goal_weight_lbs
          : current.goal_weight_lbs,
        patch.protein_target_g ?? current.protein_target_g,
        patch.carb_fat_ratio ?? current.carb_fat_ratio,
        Math.round(nextCurrentTdee),
        Math.round(nextInitialTdee),
        nextDailyTarget,
        nextMinFloor,
        patch.weight_unit ?? current.weight_unit,
        patch.last_checkin_date !== undefined
          ? patch.last_checkin_date
          : current.last_checkin_date,
        nextStartDate,
        now,
        userId,
      ],
    });

    if (patch.initial_weight_lbs !== undefined) {
      const wDate = patch.initial_weight_date || getLocalToday();
      await upsertWeightLogWithRunner(tx, userId, wDate, patch.initial_weight_lbs);
    }

    return getUserSettingsWithRunner(userId, tx);
  });
}

async function getFoodByIdWithRunner(
  userId: string,
  foodId: string,
  runner: SqlRunner
): Promise<FoodRecord | null> {
  const res = await runner.execute({
    sql: `SELECT * FROM foods WHERE user_id = ? AND id = ?`,
    args: [userId, foodId],
  });
  if (res.rows.length === 0) return null;
  return rowToFood(res.rows[0]);
}

export async function getFoodById(
  userId: string,
  foodId: string
): Promise<FoodRecord | null> {
  const db = await ensureDbReady();
  return getFoodByIdWithRunner(userId, foodId, db);
}

export async function getFoodByBarcode(
  userId: string,
  barcode: string
): Promise<FoodRecord | null> {
  const clean = normalizeBarcode(barcode);
  if (!clean) return null;
  const db = await ensureDbReady();
  const res = await db.execute({
    sql: `SELECT * FROM foods WHERE user_id = ? AND barcode = ?`,
    args: [userId, clean],
  });
  if (res.rows.length === 0) return null;
  return rowToFood(res.rows[0]);
}

async function upsertFoodWithRunner(
  runner: SqlRunner,
  userId: string,
  input: InternalUpsertFoodInput
): Promise<FoodRecord> {
  await ensureUserRow(userId, runner);
  const now = new Date().toISOString();

  const rawBarcode = input.barcode ? normalizeBarcode(input.barcode) : "";
  const cleanBarcode = rawBarcode ? rawBarcode.slice(0, 64) : null;
  const cleanExternal = input.external_id?.trim() || null;
  const cleanBrand = input.brand?.trim() || null;
  const cleanServingLabel = input.serving_label?.trim() || null;
  const cleanRecipeId = input.recipe_id?.trim() || null;

  const candidateIds = new Set<string>();
  if (input.id) {
    const byId = await getFoodByIdWithRunner(userId, input.id, runner);
    if (byId) candidateIds.add(byId.id);
  }
  if (cleanExternal) {
    const res = await runner.execute({
      sql: `SELECT id FROM foods WHERE user_id = ? AND external_id = ?`,
      args: [userId, cleanExternal],
    });
    if (res.rows.length > 0) candidateIds.add(String(res.rows[0].id));
  }
  if (cleanBarcode) {
    const res = await runner.execute({
      sql: `SELECT id FROM foods WHERE user_id = ? AND barcode = ?`,
      args: [userId, cleanBarcode],
    });
    if (res.rows.length > 0) candidateIds.add(String(res.rows[0].id));
  }
  if (cleanRecipeId) {
    const res = await runner.execute({
      sql: `SELECT id FROM foods WHERE user_id = ? AND recipe_id = ?`,
      args: [userId, cleanRecipeId],
    });
    if (res.rows.length > 0) candidateIds.add(String(res.rows[0].id));
  }

  if (candidateIds.size > 1) {
    throw new ConflictError(
      "Barcode or external ID already belongs to a different food record."
    );
  }

  const existingId = candidateIds.size === 1 ? Array.from(candidateIds)[0] : null;

  if (existingId) {
    await runner.execute({
      sql: `UPDATE foods
            SET name = ?, brand = ?, barcode = COALESCE(?, barcode),
                external_id = COALESCE(?, external_id),
                source = ?, recipe_id = COALESCE(?, recipe_id),
                serving_grams = ?, serving_label = ?,
                kcal_per_100g = ?, protein_per_100g = ?,
                carbs_per_100g = ?, fat_per_100g = ?
            WHERE user_id = ? AND id = ?`,
      args: [
        input.name,
        cleanBrand,
        cleanBarcode,
        cleanExternal,
        input.source,
        cleanRecipeId,
        input.serving_grams,
        cleanServingLabel,
        input.kcal_per_100g,
        input.protein_per_100g,
        input.carbs_per_100g,
        input.fat_per_100g,
        userId,
        existingId,
      ],
    });
    return (await getFoodByIdWithRunner(userId, existingId, runner))!;
  }

  const newId = crypto.randomUUID();
  await runner.execute({
    sql: `INSERT INTO foods (
            id, user_id, name, brand, barcode, external_id, source,
            recipe_id, serving_grams, serving_label,
            kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g,
            use_count, last_used_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
    args: [
      newId,
      userId,
      input.name,
      cleanBrand,
      cleanBarcode,
      cleanExternal,
      input.source,
      cleanRecipeId,
      input.serving_grams,
      cleanServingLabel,
      input.kcal_per_100g,
      input.protein_per_100g,
      input.carbs_per_100g,
      input.fat_per_100g,
      now,
    ],
  });

  return (await getFoodByIdWithRunner(userId, newId, runner))!;
}

export async function upsertFood(
  userId: string,
  input: InternalUpsertFoodInput
): Promise<FoodRecord> {
  return withWriteTransaction((tx) => upsertFoodWithRunner(tx, userId, input));
}

function escapeSqlLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function listFoods(
  userId: string,
  opts: { q?: string; filter?: "all" | "frequent" | "recipes"; limit?: number } = {}
): Promise<FoodRecord[]> {
  const db = await ensureDbReady();
  const rawLimit = Number.isFinite(opts.limit) ? Math.floor(opts.limit!) : 80;
  const limit = Math.min(200, Math.max(1, rawLimit));
  const where: string[] = ["user_id = ?"];
  const args: Array<string | number> = [userId];

  if (opts.filter === "recipes") {
    where.push("source = 'recipe'");
  } else if (opts.filter === "frequent") {
    where.push("use_count > 0");
  }

  const q = opts.q?.trim().slice(0, 200);
  if (q) {
    const cleanBc = normalizeBarcode(q);
    where.push(
      "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(brand, '')) LIKE ? ESCAPE '\\' OR barcode = ?)"
    );
    const like = `%${escapeSqlLike(q.toLowerCase())}%`;
    args.push(like, like, cleanBc || q);
  }

  args.push(limit);
  const res = await db.execute({
    sql: `SELECT * FROM foods
          WHERE ${where.join(" AND ")}
          ORDER BY (last_used_at IS NULL) ASC, use_count DESC, last_used_at DESC, created_at DESC
          LIMIT ?`,
    args,
  });

  return res.rows.map(rowToFood);
}

export async function getCacheBundle(
  userId: string
): Promise<{ foods: FoodRecord[]; recipes: RecipeRecord[] }> {
  const db = await ensureDbReady();
  const foodsRes = await db.execute({
    sql: `SELECT * FROM foods
          WHERE user_id = ?
          ORDER BY
            CASE WHEN source = 'recipe' THEN 0 ELSE 1 END ASC,
            use_count DESC,
            last_used_at DESC,
            created_at DESC
          LIMIT 250`,
    args: [userId],
  });
  const recipes = await listRecipes(userId);
  return {
    foods: foodsRes.rows.map(rowToFood),
    recipes,
  };
}

export async function listRecipes(userId: string): Promise<RecipeRecord[]> {
  const db = await ensureDbReady();
  const res = await db.execute({
    sql: `SELECT r.*, f.id AS projected_food_id
          FROM recipes r
          LEFT JOIN foods f ON f.recipe_id = r.id AND f.user_id = r.user_id
          WHERE r.user_id = ?
          ORDER BY r.updated_at DESC`,
    args: [userId],
  });
  return res.rows.map((r) =>
    rowToRecipe(
      r,
      r.projected_food_id !== null && r.projected_food_id !== undefined
        ? String(r.projected_food_id)
        : null
    )
  );
}

async function syncRecipeProjectedFood(
  runner: SqlRunner,
  userId: string,
  recipeId: string,
  name: string,
  totalCookedGrams: number,
  totalServings: number,
  totals: ReturnType<typeof computeRecipeTotals>
): Promise<FoodRecord> {
  const cooked = Math.max(1, totalCookedGrams);
  const servings = Math.max(0.25, totalServings);
  const scale = 100 / cooked;
  const servingGrams = Math.max(1, round1(cooked / servings));

  return upsertFoodWithRunner(runner, userId, {
    name,
    brand: "Recipe",
    source: "recipe",
    recipe_id: recipeId,
    serving_grams: clamp(servingGrams, 1, 10000),
    serving_label: (
      servings === 1
        ? `Full batch (${Math.round(cooked)}g)`
        : `1/${servings} batch (${servingGrams}g)`
    ).slice(0, 80),
    kcal_per_100g: Math.round(clamp(totals.total_kcal * scale, 0, 2000)),
    protein_per_100g: clamp(round1(totals.total_protein_g * scale), 0, 100),
    carbs_per_100g: clamp(round1(totals.total_carbs_g * scale), 0, 100),
    fat_per_100g: clamp(round1(totals.total_fat_g * scale), 0, 100),
  });
}

export async function createRecipe(
  userId: string,
  input: {
    name: string;
    total_cooked_grams: number;
    total_servings: number;
    ingredients: RecipeIngredient[];
  }
): Promise<RecipeRecord> {
  if (!Number.isFinite(input.total_cooked_grams) || input.total_cooked_grams < 1) {
    throw new BadRequestError("total_cooked_grams must be at least 1g.");
  }
  if (!Number.isFinite(input.total_servings) || input.total_servings < 0.25) {
    throw new BadRequestError("total_servings must be at least 0.25.");
  }

  return withWriteTransaction(async (tx) => {
    await ensureUserRow(userId, tx);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const normalizedIngredients: RecipeIngredient[] = input.ingredients.map(
      (ing) => ({
        ...ing,
        id: ing.id || crypto.randomUUID(),
      })
    );

    await tx.execute({
      sql: `INSERT INTO recipes (id, user_id, name, total_cooked_grams, total_servings, ingredients_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        userId,
        input.name,
        input.total_cooked_grams,
        input.total_servings,
        JSON.stringify(normalizedIngredients),
        now,
        now,
      ],
    });

    const totals = computeRecipeTotals(normalizedIngredients);
    const projectedFood = await syncRecipeProjectedFood(
      tx,
      userId,
      id,
      input.name,
      input.total_cooked_grams,
      input.total_servings,
      totals
    );

    return {
      id,
      user_id: userId,
      name: input.name,
      total_cooked_grams: input.total_cooked_grams,
      total_servings: input.total_servings,
      ingredients: normalizedIngredients,
      ...totals,
      food_id: projectedFood.id,
      created_at: now,
      updated_at: now,
    };
  });
}

export async function updateRecipe(
  userId: string,
  recipeId: string,
  input: {
    name: string;
    total_cooked_grams: number;
    total_servings: number;
    ingredients: RecipeIngredient[];
  }
): Promise<RecipeRecord | null> {
  if (!Number.isFinite(input.total_cooked_grams) || input.total_cooked_grams < 1) {
    throw new BadRequestError("total_cooked_grams must be at least 1g.");
  }
  if (!Number.isFinite(input.total_servings) || input.total_servings < 0.25) {
    throw new BadRequestError("total_servings must be at least 0.25.");
  }

  return withWriteTransaction(async (tx) => {
    const existing = await tx.execute({
      sql: `SELECT * FROM recipes WHERE user_id = ? AND id = ?`,
      args: [userId, recipeId],
    });
    if (existing.rows.length === 0) return null;

    const now = new Date().toISOString();
    const normalizedIngredients: RecipeIngredient[] = input.ingredients.map(
      (ing) => ({
        ...ing,
        id: ing.id || crypto.randomUUID(),
      })
    );

    await tx.execute({
      sql: `UPDATE recipes
            SET name = ?, total_cooked_grams = ?, total_servings = ?, ingredients_json = ?, updated_at = ?
            WHERE user_id = ? AND id = ?`,
      args: [
        input.name,
        input.total_cooked_grams,
        input.total_servings,
        JSON.stringify(normalizedIngredients),
        now,
        userId,
        recipeId,
      ],
    });

    const totals = computeRecipeTotals(normalizedIngredients);
    const projectedFood = await syncRecipeProjectedFood(
      tx,
      userId,
      recipeId,
      input.name,
      input.total_cooked_grams,
      input.total_servings,
      totals
    );

    return {
      id: recipeId,
      user_id: userId,
      name: input.name,
      total_cooked_grams: input.total_cooked_grams,
      total_servings: input.total_servings,
      ingredients: normalizedIngredients,
      ...totals,
      food_id: projectedFood.id,
      created_at: String(existing.rows[0].created_at),
      updated_at: now,
    };
  });
}

export async function deleteRecipe(
  userId: string,
  recipeId: string
): Promise<boolean> {
  return withWriteTransaction(async (tx) => {
    await tx.execute({
      sql: `DELETE FROM foods WHERE user_id = ? AND recipe_id = ?`,
      args: [userId, recipeId],
    });
    const res = await tx.execute({
      sql: `DELETE FROM recipes WHERE user_id = ? AND id = ?`,
      args: [userId, recipeId],
    });
    return res.rowsAffected > 0;
  });
}

export async function listFoodLogsByDate(
  userId: string,
  date: string
): Promise<FoodLogRecord[]> {
  const db = await ensureDbReady();
  const res = await db.execute({
    sql: `SELECT * FROM food_logs
          WHERE user_id = ? AND date = ?
          ORDER BY logged_at ASC, id ASC`,
    args: [userId, date],
  });
  return res.rows.map(rowToFoodLog);
}

export async function createFoodLogs(
  userId: string,
  date: string,
  loggedAt: string,
  items: Array<{
    food_id?: string | null;
    food?: InternalUpsertFoodInput;
    save_to_foods?: boolean;
    label: string;
    grams: number;
    kcal: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    source: string;
  }>
): Promise<{ logs: FoodLogRecord[]; savedFoods: FoodRecord[] }> {
  return withWriteTransaction(async (tx) => {
    await ensureUserRow(userId, tx);
    const now = new Date().toISOString();

    const createdLogs: FoodLogRecord[] = [];
    const savedFoodsById = new Map<string, FoodRecord>();
    let loggedAnyPositiveKcal = false;

    for (const item of items) {
      let resolvedFoodId: string | null = item.food_id ?? null;

      if (resolvedFoodId) {
        const owned = await getFoodByIdWithRunner(userId, resolvedFoodId, tx);
        if (!owned) {
          throw new BadRequestError("Referenced food was not found.");
        }
      } else if (item.food) {
        const foodRec = await upsertFoodWithRunner(tx, userId, item.food);
        resolvedFoodId = foodRec.id;
        savedFoodsById.set(foodRec.id, foodRec);
      } else if (item.save_to_foods && item.grams >= 1) {
        const scale = 100 / item.grams;
        const foodRec = await upsertFoodWithRunner(tx, userId, {
          name: item.label.slice(0, 200),
          source: (["usda", "off", "custom", "ai", "recipe"].includes(item.source)
            ? item.source
            : "ai") as FoodSource,
          serving_grams: clamp(round1(item.grams), 1, 10000),
          serving_label: `${Math.round(item.grams)}g`,
          kcal_per_100g: Math.round(clamp(item.kcal * scale, 0, 2000)),
          protein_per_100g: clamp(round1(item.protein_g * scale), 0, 100),
          carbs_per_100g: clamp(round1(item.carbs_g * scale), 0, 100),
          fat_per_100g: clamp(round1(item.fat_g * scale), 0, 100),
        });
        resolvedFoodId = foodRec.id;
        savedFoodsById.set(foodRec.id, foodRec);
      }

      if (resolvedFoodId) {
        await tx.execute({
          sql: `UPDATE foods
                SET use_count = use_count + 1,
                    last_used_at = ?
                WHERE user_id = ? AND id = ?`,
          args: [now, userId, resolvedFoodId],
        });
        const refreshed = await getFoodByIdWithRunner(userId, resolvedFoodId, tx);
        if (refreshed) {
          savedFoodsById.set(refreshed.id, refreshed);
        }
      }

      const logId = crypto.randomUUID();
      const cleanKcal = Math.max(0, Math.round(item.kcal));
      const cleanP = round1(Math.max(0, item.protein_g));
      const cleanC = round1(Math.max(0, item.carbs_g));
      const cleanF = round1(Math.max(0, item.fat_g));
      const cleanG = round1(Math.max(0, item.grams));

      if (cleanKcal > 0) loggedAnyPositiveKcal = true;

      await tx.execute({
        sql: `INSERT INTO food_logs (
                id, user_id, date, logged_at, food_id, label,
                grams, kcal, protein_g, carbs_g, fat_g, source
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          logId,
          userId,
          date,
          loggedAt,
          resolvedFoodId,
          item.label,
          cleanG,
          cleanKcal,
          cleanP,
          cleanC,
          cleanF,
          item.source,
        ],
      });

      createdLogs.push({
        id: logId,
        user_id: userId,
        date,
        logged_at: loggedAt,
        food_id: resolvedFoodId,
        label: item.label,
        grams: cleanG,
        kcal: cleanKcal,
        protein_g: cleanP,
        carbs_g: cleanC,
        fat_g: cleanF,
        source: item.source,
      });
    }

    if (loggedAnyPositiveKcal) {
      await tx.execute({
        sql: `UPDATE day_meta SET is_fasting = 0 WHERE user_id = ? AND date = ?`,
        args: [userId, date],
      });
    }

    return {
      logs: createdLogs,
      savedFoods: Array.from(savedFoodsById.values()),
    };
  });
}

export async function updateFoodLog(
  userId: string,
  logId: string,
  patch: {
    label?: string;
    grams?: number;
    kcal?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  }
): Promise<FoodLogRecord | null> {
  return withWriteTransaction(async (tx) => {
    const existing = await tx.execute({
      sql: `SELECT * FROM food_logs WHERE user_id = ? AND id = ?`,
      args: [userId, logId],
    });
    if (existing.rows.length === 0) return null;
    const current = rowToFoodLog(existing.rows[0]);

    const nextLabel = patch.label ?? current.label;
    const nextGrams =
      patch.grams !== undefined ? round1(patch.grams) : current.grams;
    const nextKcal =
      patch.kcal !== undefined ? Math.round(patch.kcal) : current.kcal;
    const nextP =
      patch.protein_g !== undefined
        ? round1(patch.protein_g)
        : current.protein_g;
    const nextC =
      patch.carbs_g !== undefined ? round1(patch.carbs_g) : current.carbs_g;
    const nextF =
      patch.fat_g !== undefined ? round1(patch.fat_g) : current.fat_g;

    await tx.execute({
      sql: `UPDATE food_logs
            SET label = ?, grams = ?, kcal = ?, protein_g = ?, carbs_g = ?, fat_g = ?
            WHERE user_id = ? AND id = ?`,
      args: [nextLabel, nextGrams, nextKcal, nextP, nextC, nextF, userId, logId],
    });

    if (nextKcal > 0) {
      await tx.execute({
        sql: `UPDATE day_meta SET is_fasting = 0 WHERE user_id = ? AND date = ?`,
        args: [userId, current.date],
      });
    }

    return {
      ...current,
      label: nextLabel,
      grams: nextGrams,
      kcal: nextKcal,
      protein_g: nextP,
      carbs_g: nextC,
      fat_g: nextF,
    };
  });
}

export async function deleteFoodLog(
  userId: string,
  logId: string
): Promise<boolean> {
  const db = await ensureDbReady();
  const res = await db.execute({
    sql: `DELETE FROM food_logs WHERE user_id = ? AND id = ?`,
    args: [userId, logId],
  });
  return res.rowsAffected > 0;
}

export async function getDayMeta(
  userId: string,
  date: string
): Promise<DayMetaRecord> {
  const db = await ensureDbReady();
  const res = await db.execute({
    sql: `SELECT * FROM day_meta WHERE user_id = ? AND date = ?`,
    args: [userId, date],
  });
  if (res.rows.length === 0) {
    return { user_id: userId, date, is_fasting: false, notes: null };
  }
  const row = res.rows[0];
  return {
    user_id: userId,
    date,
    is_fasting: Number(row.is_fasting) === 1,
    notes:
      row.notes !== null && row.notes !== undefined ? String(row.notes) : null,
  };
}

export async function setDayFasting(
  userId: string,
  date: string,
  isFasting: boolean,
  notes?: string | null
): Promise<DayMetaRecord> {
  return withWriteTransaction(async (tx) => {
    await ensureUserRow(userId, tx);

    if (isFasting) {
      const sumRes = await tx.execute({
        sql: `SELECT COALESCE(SUM(kcal), 0) AS total_kcal FROM food_logs WHERE user_id = ? AND date = ?`,
        args: [userId, date],
      });
      if (Number(sumRes.rows[0]?.total_kcal ?? 0) > 0) {
        throw new BadRequestError(
          "Cannot mark a day with logged calories as a fasting day."
        );
      }
    }

    if (notes === undefined) {
      await tx.execute({
        sql: `INSERT INTO day_meta (user_id, date, is_fasting, notes)
              VALUES (?, ?, ?, NULL)
              ON CONFLICT(user_id, date) DO UPDATE SET
                is_fasting = excluded.is_fasting`,
        args: [userId, date, isFasting ? 1 : 0],
      });
    } else {
      await tx.execute({
        sql: `INSERT INTO day_meta (user_id, date, is_fasting, notes)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(user_id, date) DO UPDATE SET
                is_fasting = excluded.is_fasting,
                notes = excluded.notes`,
        args: [userId, date, isFasting ? 1 : 0, notes],
      });
    }

    const res = await tx.execute({
      sql: `SELECT * FROM day_meta WHERE user_id = ? AND date = ?`,
      args: [userId, date],
    });
    const row = res.rows[0];
    return {
      user_id: userId,
      date,
      is_fasting: Number(row.is_fasting) === 1,
      notes:
        row.notes !== null && row.notes !== undefined
          ? String(row.notes)
          : null,
    };
  });
}

async function listWeightLogsWithRunner(
  userId: string,
  runner: SqlRunner
): Promise<WeightLogRecord[]> {
  const res = await runner.execute({
    sql: `SELECT * FROM weight_logs WHERE user_id = ? ORDER BY date ASC`,
    args: [userId],
  });
  return res.rows.map(rowToWeightLog);
}

export async function listWeightLogs(userId: string): Promise<WeightLogRecord[]> {
  const db = await ensureDbReady();
  return listWeightLogsWithRunner(userId, db);
}

export async function recomputeAndPersistTrendsTx(
  runner: SqlRunner,
  userId: string
): Promise<WeightLogRecord[]> {
  const res = await runner.execute({
    sql: `SELECT date, scale_weight_lbs, updated_at FROM weight_logs WHERE user_id = ? ORDER BY date ASC`,
    args: [userId],
  });
  if (res.rows.length === 0) return [];

  const samples: WeightSample[] = res.rows.map((r) => ({
    date: String(r.date),
    scale_weight_lbs: Number(r.scale_weight_lbs),
  }));
  const series = computeTrendSeries(samples);
  const trendByDate = new Map(series.map((p) => [p.date, p.trend_weight_lbs]));

  const results: WeightLogRecord[] = [];
  for (const row of res.rows) {
    const date = String(row.date);
    const scale = Number(row.scale_weight_lbs);
    const trend = trendByDate.get(date) ?? scale;
    await runner.execute({
      sql: `UPDATE weight_logs SET trend_weight_lbs = ? WHERE user_id = ? AND date = ?`,
      args: [trend, userId, date],
    });
    results.push({
      user_id: userId,
      date,
      scale_weight_lbs: scale,
      trend_weight_lbs: trend,
      updated_at: String(row.updated_at),
    });
  }

  return results;
}

async function upsertWeightLogWithRunner(
  runner: SqlRunner,
  userId: string,
  date: string,
  scaleWeightLbs: number
): Promise<WeightLogRecord[]> {
  await ensureUserRow(userId, runner);
  const now = new Date().toISOString();
  const cleanScale = round1(scaleWeightLbs);

  await runner.execute({
    sql: `INSERT INTO weight_logs (user_id, date, scale_weight_lbs, trend_weight_lbs, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(user_id, date) DO UPDATE SET
            scale_weight_lbs = excluded.scale_weight_lbs,
            updated_at = excluded.updated_at`,
    args: [userId, date, cleanScale, cleanScale, now],
  });

  return recomputeAndPersistTrendsTx(runner, userId);
}

export async function upsertWeightLog(
  userId: string,
  date: string,
  scaleWeightLbs: number
): Promise<WeightLogRecord[]> {
  return withWriteTransaction((tx) =>
    upsertWeightLogWithRunner(tx, userId, date, scaleWeightLbs)
  );
}

export async function deleteWeightLog(
  userId: string,
  date: string
): Promise<{ deleted: boolean; weights: WeightLogRecord[] }> {
  return withWriteTransaction(async (tx) => {
    const res = await tx.execute({
      sql: `DELETE FROM weight_logs WHERE user_id = ? AND date = ?`,
      args: [userId, date],
    });
    if (res.rowsAffected === 0) {
      return {
        deleted: false,
        weights: await listWeightLogsWithRunner(userId, tx),
      };
    }
    return {
      deleted: true,
      weights: await recomputeAndPersistTrendsTx(tx, userId),
    };
  });
}

export async function getDailyIntakeSamples(
  userId: string
): Promise<DailyIntakeSample[]> {
  const db = await ensureDbReady();

  const logsRes = await db.execute({
    sql: `SELECT date, SUM(kcal) AS total_kcal
          FROM food_logs
          WHERE user_id = ?
          GROUP BY date`,
    args: [userId],
  });

  const metaRes = await db.execute({
    sql: `SELECT date, is_fasting FROM day_meta WHERE user_id = ?`,
    args: [userId],
  });

  const map = new Map<string, DailyIntakeSample>();
  for (const row of logsRes.rows) {
    const date = String(row.date);
    map.set(date, {
      date,
      total_kcal: Number(row.total_kcal ?? 0),
      is_fasting: false,
    });
  }

  for (const row of metaRes.rows) {
    const date = String(row.date);
    const fasting = Number(row.is_fasting) === 1;
    const existing = map.get(date);
    if (existing) {
      existing.is_fasting = fasting;
    } else if (fasting) {
      map.set(date, { date, total_kcal: 0, is_fasting: true });
    }
  }

  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export async function listCheckinHistory(
  userId: string,
  limit = 20
): Promise<CheckinHistoryRecord[]> {
  const db = await ensureDbReady();
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
  const res = await db.execute({
    sql: `SELECT * FROM checkin_history
          WHERE user_id = ?
          ORDER BY checkin_date DESC, created_at DESC
          LIMIT ?`,
    args: [userId, safeLimit],
  });
  return res.rows.map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    checkin_date: String(r.checkin_date),
    previous_tdee_kcal: Number(r.previous_tdee_kcal),
    new_tdee_kcal: Number(r.new_tdee_kcal),
    previous_target_kcal: Number(r.previous_target_kcal),
    proposed_target_kcal: Number(r.proposed_target_kcal),
    accepted_target_kcal:
      r.accepted_target_kcal !== null && r.accepted_target_kcal !== undefined
        ? Number(r.accepted_target_kcal)
        : null,
    status: String(r.status) as "accepted" | "dismissed",
    created_at: String(r.created_at),
  }));
}

export async function recordCheckinDecision(
  userId: string,
  params: {
    checkinDate: string;
    previousTdeeKcal: number;
    newTdeeKcal: number;
    previousTargetKcal: number;
    proposedTargetKcal: number;
    status: "accepted" | "dismissed";
  }
): Promise<{ history: CheckinHistoryRecord; settings: UserSettings }> {
  return withWriteTransaction(async (tx) => {
    const existing = await tx.execute({
      sql: `SELECT id FROM checkin_history WHERE user_id = ? AND checkin_date = ?`,
      args: [userId, params.checkinDate],
    });
    if (existing.rows.length > 0) {
      throw new ConflictError("A check-in decision was already recorded for this date.");
    }

    const current = await getUserSettingsWithRunner(userId, tx);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const acceptedTarget =
      params.status === "accepted" ? params.proposedTargetKcal : null;

    await tx.execute({
      sql: `INSERT INTO checkin_history (
              id, user_id, checkin_date, previous_tdee_kcal, new_tdee_kcal,
              previous_target_kcal, proposed_target_kcal, accepted_target_kcal,
              status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        userId,
        params.checkinDate,
        params.previousTdeeKcal,
        params.newTdeeKcal,
        params.previousTargetKcal,
        params.proposedTargetKcal,
        acceptedTarget,
        params.status,
        now,
      ],
    });

    const nextTarget = Math.max(
      current.min_kcal_floor,
      Math.round(
        params.status === "accepted"
          ? params.proposedTargetKcal
          : params.previousTargetKcal
      )
    );

    await tx.execute({
      sql: `UPDATE user_settings
            SET current_tdee_kcal = ?,
                daily_kcal_target = ?,
                last_checkin_date = ?,
                updated_at = ?
            WHERE user_id = ?`,
      args: [
        Math.round(params.newTdeeKcal),
        nextTarget,
        params.checkinDate,
        now,
        userId,
      ],
    });

    const updatedSettings = await getUserSettingsWithRunner(userId, tx);
    return {
      history: {
        id,
        user_id: userId,
        checkin_date: params.checkinDate,
        previous_tdee_kcal: params.previousTdeeKcal,
        new_tdee_kcal: params.newTdeeKcal,
        previous_target_kcal: params.previousTargetKcal,
        proposed_target_kcal: params.proposedTargetKcal,
        accepted_target_kcal: acceptedTarget,
        status: params.status,
        created_at: now,
      },
      settings: updatedSettings,
    };
  });
}
