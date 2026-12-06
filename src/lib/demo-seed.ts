import { addDays, getLocalToday } from "./date";
import { computeAdaptiveState } from "./adaptive-engine";
import { scalePer100g } from "./nutrition";
import {
  createFoodLogs,
  createRecipe,
  ensureDbReady,
  ensureUserRow,
  getDailyIntakeSamples,
  getUserSettings,
  listWeightLogs,
  recomputeAndPersistTrendsTx,
  setDayFasting,
  updateUserSettings,
  upsertFood,
  withWriteTransaction,
} from "./db";

export async function clearUserData(userId: string): Promise<void> {
  await withWriteTransaction(async (tx) => {
    await ensureUserRow(userId, tx);
    await tx.execute({
      sql: `DELETE FROM food_logs WHERE user_id = ?`,
      args: [userId],
    });
    await tx.execute({
      sql: `DELETE FROM day_meta WHERE user_id = ?`,
      args: [userId],
    });
    await tx.execute({
      sql: `DELETE FROM weight_logs WHERE user_id = ?`,
      args: [userId],
    });
    await tx.execute({
      sql: `DELETE FROM checkin_history WHERE user_id = ?`,
      args: [userId],
    });
    await tx.execute({
      sql: `DELETE FROM foods WHERE user_id = ?`,
      args: [userId],
    });
    await tx.execute({
      sql: `DELETE FROM recipes WHERE user_id = ?`,
      args: [userId],
    });

    const now = new Date().toISOString();
    await tx.execute({
      sql: `UPDATE user_settings
            SET onboarding_completed = 0,
                goal_type = 'maintain',
                weekly_rate_lbs = 0,
                goal_weight_lbs = NULL,
                protein_target_g = 150,
                carb_fat_ratio = 0.55,
                current_tdee_kcal = 2200,
                initial_tdee_kcal = 2200,
                daily_kcal_target = 2200,
                min_kcal_floor = 1200,
                weight_unit = 'lbs',
                last_checkin_date = NULL,
                tdee_start_date = NULL,
                updated_at = ?
            WHERE user_id = ?`,
      args: [now, userId],
    });
  });
}

/**
 * Seeds a realistic 21-day fat-loss cycle ending on `todayYmd`:
 * - Starting expenditure estimate 2250 kcal/day vs. observed ~2400+ kcal/day expenditure
 *   on ~2050 kcal/day intake and ~1.0 lb/wk loss
 * - Includes 1 intentional fasting day (day 6) and 1 forgotten/unlogged day (day 11)
 * - Includes 18 scale weigh-ins inserted in one transaction
 * - Sets last_checkin_date 8 days ago so the Weekly Check-In banner is live immediately
 */
export async function seedDemoData(
  userId: string,
  todayYmd = getLocalToday()
): Promise<void> {
  await ensureDbReady();
  await clearUserData(userId);

  const startYmd = addDays(todayYmd, -20);
  const lastCheckinYmd = addDays(todayYmd, -8);

  await updateUserSettings(userId, {
    onboarding_completed: true,
    goal_type: "lose",
    weekly_rate_lbs: -1.0,
    goal_weight_lbs: 172,
    protein_target_g: 165,
    carb_fat_ratio: 0.58,
    initial_tdee_kcal: 2250,
    current_tdee_kcal: 2250,
    daily_kcal_target: 1850,
    min_kcal_floor: 1300,
    weight_unit: "lbs",
    tdee_start_date: startYmd,
    last_checkin_date: lastCheckinYmd,
  });

  const oats = await upsertFood(userId, {
    name: "Rolled Oats, Dry",
    brand: "USDA SR Legacy",
    external_id: "usda:173904",
    source: "usda",
    serving_grams: 80,
    serving_label: "1 cup dry (80g)",
    kcal_per_100g: 379,
    protein_per_100g: 13.2,
    carbs_per_100g: 67.7,
    fat_per_100g: 6.5,
  });

  const whey = await upsertFood(userId, {
    name: "Whey Protein Isolate (Vanilla)",
    brand: "Optimum Nutrition",
    barcode: "748927028638",
    external_id: "off:748927028638",
    source: "off",
    serving_grams: 31,
    serving_label: "1 scoop (31g)",
    kcal_per_100g: 387,
    protein_per_100g: 77.4,
    carbs_per_100g: 9.7,
    fat_per_100g: 3.2,
  });

  const chicken = await upsertFood(userId, {
    name: "Chicken Breast, Grilled, Skinless",
    brand: "USDA Foundation",
    external_id: "usda:171077",
    source: "usda",
    serving_grams: 170,
    serving_label: "1 medium breast (170g)",
    kcal_per_100g: 165,
    protein_per_100g: 31.0,
    carbs_per_100g: 0,
    fat_per_100g: 3.6,
  });

  const rice = await upsertFood(userId, {
    name: "Jasmine Rice, Cooked",
    brand: "USDA SR Legacy",
    external_id: "usda:169757",
    source: "usda",
    serving_grams: 200,
    serving_label: "1 bowl (200g)",
    kcal_per_100g: 130,
    protein_per_100g: 2.7,
    carbs_per_100g: 28.2,
    fat_per_100g: 0.3,
  });

  const yogurt = await upsertFood(userId, {
    name: "0% Greek Yogurt, Plain",
    brand: "Fage Total",
    barcode: "689544080102",
    external_id: "off:689544080102",
    source: "off",
    serving_grams: 200,
    serving_label: "1 cup (200g)",
    kcal_per_100g: 54,
    protein_per_100g: 10.3,
    carbs_per_100g: 3.0,
    fat_per_100g: 0,
  });

  const salmon = await upsertFood(userId, {
    name: "Atlantic Salmon, Baked",
    brand: "USDA Foundation",
    external_id: "usda:175167",
    source: "usda",
    serving_grams: 160,
    serving_label: "1 fillet (160g)",
    kcal_per_100g: 206,
    protein_per_100g: 22.1,
    carbs_per_100g: 0,
    fat_per_100g: 12.4,
  });

  const avocado = await upsertFood(userId, {
    name: "Avocado, Raw",
    brand: "USDA Foundation",
    external_id: "usda:171705",
    source: "usda",
    serving_grams: 75,
    serving_label: "1/2 avocado (75g)",
    kcal_per_100g: 160,
    protein_per_100g: 2.0,
    carbs_per_100g: 8.5,
    fat_per_100g: 14.7,
  });

  const berries = await upsertFood(userId, {
    name: "Blueberries, Fresh",
    brand: "USDA Foundation",
    external_id: "usda:171711",
    source: "usda",
    serving_grams: 100,
    serving_label: "2/3 cup (100g)",
    kcal_per_100g: 57,
    protein_per_100g: 0.7,
    carbs_per_100g: 14.5,
    fat_per_100g: 0.3,
  });

  const turkeyChili = await createRecipe(userId, {
    name: "High-Protein Turkey Chili",
    total_cooked_grams: 1600,
    total_servings: 4,
    ingredients: [
      { name: "93% Lean Ground Turkey", grams: 900, kcal: 1350, protein_g: 180, carbs_g: 0, fat_g: 68 },
      { name: "Black Beans, Drained", grams: 420, kcal: 546, protein_g: 36, carbs_g: 98, fat_g: 2 },
      { name: "Crushed Tomatoes", grams: 500, kcal: 160, protein_g: 8, carbs_g: 35, fat_g: 1 },
      { name: "Onion & Bell Pepper", grams: 240, kcal: 84, protein_g: 3, carbs_g: 19, fat_g: 0.5 },
    ],
  });

  await createRecipe(userId, {
    name: "Overnight Protein Oats",
    total_cooked_grams: 340,
    total_servings: 1,
    ingredients: [
      { name: "Rolled Oats", grams: 80, kcal: 303, protein_g: 10.6, carbs_g: 54.2, fat_g: 5.2 },
      { name: "Whey Isolate", grams: 31, kcal: 120, protein_g: 24.0, carbs_g: 3.0, fat_g: 1.0 },
      { name: "0% Greek Yogurt", grams: 150, kcal: 81, protein_g: 15.5, carbs_g: 4.5, fat_g: 0 },
      { name: "Blueberries", grams: 79, kcal: 45, protein_g: 0.6, carbs_g: 11.5, fat_g: 0.2 },
    ],
  });

  // Insert all 18 weigh-ins in one transaction and compute EMA trends once
  const weightOffsets: Array<number | null> = [
    182.4, 182.8, 182.1, null, 181.9, 182.3, 181.6,
    181.4, 181.1, null, 181.5, 180.8, 180.6, 180.9,
    180.4, 180.1, null, 180.5, 179.9, 179.8, 179.6,
  ];

  await withWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    for (let i = 0; i < 21; i++) {
      const w = weightOffsets[i];
      if (w === null) continue;
      const d = addDays(startYmd, i);
      await tx.execute({
        sql: `INSERT INTO weight_logs (user_id, date, scale_weight_lbs, trend_weight_lbs, updated_at)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(user_id, date) DO UPDATE SET
                scale_weight_lbs = excluded.scale_weight_lbs,
                updated_at = excluded.updated_at`,
        args: [userId, d, w, w, now],
      });
    }
    await recomputeAndPersistTrendsTx(tx, userId);
  });

  function scaleFood(f: typeof oats, grams: number) {
    return {
      food_id: f.id,
      label: f.name,
      grams,
      ...scalePer100g(f, grams),
      source: f.source,
    };
  }

  for (let i = 0; i < 21; i++) {
    const d = addDays(startYmd, i);

    if (i === 6) {
      await setDayFasting(userId, d, true, "24h travel fast");
      continue;
    }
    if (i === 11) {
      continue;
    }

    if (i === 20) {
      await createFoodLogs(userId, d, `${d}T15:15:00.000Z`, [
        scaleFood(oats, 75),
        scaleFood(whey, 31),
        scaleFood(berries, 90),
      ]);
      await createFoodLogs(userId, d, `${d}T19:45:00.000Z`, [
        scaleFood(chicken, 210),
        scaleFood(rice, 220),
        scaleFood(avocado, 60),
      ]);
      continue;
    }

    await createFoodLogs(userId, d, `${d}T15:10:00.000Z`, [
      scaleFood(oats, 80),
      scaleFood(whey, 31),
      scaleFood(berries, 100),
    ]);

    await createFoodLogs(userId, d, `${d}T19:30:00.000Z`, [
      scaleFood(chicken, 200),
      scaleFood(rice, 240),
      scaleFood(avocado, i % 2 === 0 ? 75 : 50),
    ]);

    if (i % 3 === 0) {
      await createFoodLogs(userId, d, `${d}T23:45:00.000Z`, [
        {
          food_id: turkeyChili.food_id,
          label: "High-Protein Turkey Chili",
          grams: 450,
          kcal: 602,
          protein_g: 63.8,
          carbs_g: 42.8,
          fat_g: 20.1,
          source: "recipe",
        },
        scaleFood(yogurt, 180),
      ]);
    } else {
      await createFoodLogs(userId, d, `${d}T23:45:00.000Z`, [
        scaleFood(salmon, 180),
        scaleFood(rice, 200),
        scaleFood(yogurt, 200),
      ]);
    }
  }

  const [weightLogs, dailyIntake, settings] = await Promise.all([
    listWeightLogs(userId),
    getDailyIntakeSamples(userId),
    getUserSettings(userId),
  ]);
  const state = computeAdaptiveState({
    weightLogs,
    dailyIntake,
    settings,
    asOfDate: todayYmd,
  });
  await updateUserSettings(userId, {
    current_tdee_kcal: state.estimatedTdeeKcal,
  });
}
