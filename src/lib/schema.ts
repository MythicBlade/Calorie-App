export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    display_name TEXT NOT NULL DEFAULT 'Local User',
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS recipes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    total_cooked_grams REAL NOT NULL,
    total_servings REAL NOT NULL DEFAULT 1,
    ingredients_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, id)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_recipes_user_updated
   ON recipes (user_id, updated_at DESC)`,

  `CREATE TABLE IF NOT EXISTS foods (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    brand TEXT,
    barcode TEXT,
    external_id TEXT,
    source TEXT NOT NULL CHECK(source IN ('usda', 'off', 'custom', 'ai', 'recipe')),
    recipe_id TEXT,
    serving_grams REAL NOT NULL DEFAULT 100,
    serving_label TEXT,
    kcal_per_100g REAL NOT NULL,
    protein_per_100g REAL NOT NULL DEFAULT 0,
    carbs_per_100g REAL NOT NULL DEFAULT 0,
    fat_per_100g REAL NOT NULL DEFAULT 0,
    use_count INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, id),
    FOREIGN KEY (user_id, recipe_id) REFERENCES recipes(user_id, id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_foods_user_recent
   ON foods (user_id, last_used_at DESC, use_count DESC)`,

  `CREATE UNIQUE INDEX IF NOT EXISTS idx_foods_user_barcode
   ON foods (user_id, barcode)
   WHERE barcode IS NOT NULL`,

  `CREATE UNIQUE INDEX IF NOT EXISTS idx_foods_user_external
   ON foods (user_id, external_id)
   WHERE external_id IS NOT NULL`,

  `CREATE UNIQUE INDEX IF NOT EXISTS idx_foods_user_recipe
   ON foods (user_id, recipe_id)
   WHERE recipe_id IS NOT NULL`,

  `CREATE TABLE IF NOT EXISTS food_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    logged_at TEXT NOT NULL,
    food_id TEXT REFERENCES foods(id) ON DELETE SET NULL,
    label TEXT NOT NULL,
    grams REAL NOT NULL,
    kcal REAL NOT NULL,
    protein_g REAL NOT NULL DEFAULT 0,
    carbs_g REAL NOT NULL DEFAULT 0,
    fat_g REAL NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'custom'
  )`,

  `CREATE INDEX IF NOT EXISTS idx_food_logs_user_date
   ON food_logs (user_id, date, logged_at)`,

  `CREATE TABLE IF NOT EXISTS weight_logs (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    scale_weight_lbs REAL NOT NULL,
    trend_weight_lbs REAL NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, date)
  )`,

  `CREATE TABLE IF NOT EXISTS day_meta (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    is_fasting INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    PRIMARY KEY (user_id, date)
  )`,

  `CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    onboarding_completed INTEGER NOT NULL DEFAULT 0,
    goal_type TEXT NOT NULL DEFAULT 'maintain' CHECK(goal_type IN ('lose', 'maintain', 'gain')),
    weekly_rate_lbs REAL NOT NULL DEFAULT 0,
    goal_weight_lbs REAL,
    protein_target_g REAL NOT NULL DEFAULT 150,
    carb_fat_ratio REAL NOT NULL DEFAULT 0.55,
    current_tdee_kcal REAL NOT NULL DEFAULT 2200,
    initial_tdee_kcal REAL NOT NULL DEFAULT 2200,
    daily_kcal_target REAL NOT NULL DEFAULT 2200,
    min_kcal_floor REAL NOT NULL DEFAULT 1200,
    weight_unit TEXT NOT NULL DEFAULT 'lbs' CHECK(weight_unit IN ('lbs', 'kg')),
    last_checkin_date TEXT,
    tdee_start_date TEXT,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS checkin_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    checkin_date TEXT NOT NULL,
    previous_tdee_kcal REAL NOT NULL,
    new_tdee_kcal REAL NOT NULL,
    previous_target_kcal REAL NOT NULL,
    proposed_target_kcal REAL NOT NULL,
    accepted_target_kcal REAL,
    status TEXT NOT NULL CHECK(status IN ('accepted', 'dismissed')),
    created_at TEXT NOT NULL
  )`,
];
