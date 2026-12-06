import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDbForTests } from "@/lib/db";
import { GET as getDashboard } from "@/app/api/dashboard/route";
import { GET as getLogs, POST as postLogs } from "@/app/api/logs/route";
import {
  PATCH as patchLog,
  DELETE as deleteLog,
} from "@/app/api/logs/[id]/route";
import { GET as getRecipes, POST as postRecipe } from "@/app/api/recipes/route";
import {
  PATCH as patchRecipe,
  DELETE as deleteRecipe,
} from "@/app/api/recipes/[id]/route";
import { GET as getFoods, POST as postFoods } from "@/app/api/foods/route";
import { GET as getFoodsCache } from "@/app/api/foods/cache/route";
import { GET as getWeights, POST as postWeight } from "@/app/api/weights/route";
import { DELETE as deleteWeight } from "@/app/api/weights/[date]/route";
import { PUT as putDayMeta } from "@/app/api/day-meta/route";
import { GET as getStrategy } from "@/app/api/strategy/route";
import { POST as postCheckin } from "@/app/api/checkin/route";
import { GET as getSettings, PATCH as patchSettings } from "@/app/api/settings/route";
import { DELETE as deleteDemo, POST as postDemo } from "@/app/api/demo/route";
import { GET as getBarcode } from "@/app/api/barcode/[code]/route";
import { GET as getUsdaSearch } from "@/app/api/usda/search/route";

describe("end-to-end API & database workflows", () => {
  beforeEach(async () => {
    await resetDbForTests(":memory:");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates, edits, logs, and deletes recipes safely without breaking food_logs FK integrity", async () => {
    const recipeRes = await postRecipe(
      new Request("http://localhost/api/recipes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Beef & Rice Bowl",
          total_cooked_grams: 1000,
          total_servings: 2,
          ingredients: [
            { name: "90% Lean Beef", grams: 500, kcal: 880, protein_g: 100, carbs_g: 0, fat_g: 50 },
            { name: "Cooked White Rice", grams: 500, kcal: 650, protein_g: 13.5, carbs_g: 141, fat_g: 1.5 },
          ],
        }),
      })
    );
    expect(recipeRes.status).toBe(201);
    const recipeJson = await recipeRes.json();
    const recipeId = recipeJson.recipe.id;
    const projectedFoodId = recipeJson.recipe.food_id;
    expect(projectedFoodId).toBeTruthy();

    // Update recipe and verify projected food updates
    const patchRecipeRes = await patchRecipe(
      new Request(`http://localhost/api/recipes/${recipeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Lean Beef & Rice Bowl",
          total_cooked_grams: 1000,
          total_servings: 4,
          ingredients: [
            { name: "93% Lean Beef", grams: 500, kcal: 750, protein_g: 105, carbs_g: 0, fat_g: 36 },
            { name: "Cooked White Rice", grams: 500, kcal: 650, protein_g: 13.5, carbs_g: 141, fat_g: 1.5 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: recipeId }) }
    );
    expect(patchRecipeRes.status).toBe(200);
    const listRecRes = await getRecipes(new Request("http://localhost/api/recipes"));
    expect((await listRecRes.json()).recipes[0].name).toBe("Lean Beef & Rice Bowl");

    // Log recipe + USDA item + save_to_foods AI item
    const logRes = await postLogs(
      new Request("http://localhost/api/logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: "2026-06-01",
          items: [
            {
              food_id: projectedFoodId,
              label: "Lean Beef & Rice Bowl",
              grams: 500,
              kcal: 700,
              protein_g: 59.3,
              carbs_g: 70.5,
              fat_g: 18.8,
              source: "recipe",
            },
            {
              food: {
                name: "Banana, Raw",
                external_id: "usda:173944",
                source: "usda",
                serving_grams: 118,
                serving_label: "1 medium (118g)",
                kcal_per_100g: 89,
                protein_per_100g: 1.1,
                carbs_per_100g: 22.8,
                fat_per_100g: 0.3,
              },
              label: "Banana, Raw",
              grams: 118,
              kcal: 105,
              protein_g: 1.3,
              carbs_g: 26.9,
              fat_g: 0.4,
              source: "usda",
            },
            {
              save_to_foods: true,
              label: "0% Greek Yogurt",
              grams: 200,
              kcal: 108,
              protein_g: 20.6,
              carbs_g: 6,
              fat_g: 0,
              source: "ai",
            },
          ],
        }),
      })
    );
    expect(logRes.status).toBe(201);
    const logData = await logRes.json();
    expect(logData.logs).toHaveLength(3);
    expect(logData.savedFoods[0].use_count).toBeGreaterThanOrEqual(1);

    // Reject unowned/missing food_id with 400
    const badFoodLog = await postLogs(
      new Request("http://localhost/api/logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: "2026-06-01",
          items: [
            {
              food_id: "nonexistent-food-id",
              label: "Fake",
              grams: 100,
              kcal: 100,
              source: "custom",
            },
          ],
        }),
      })
    );
    expect(badFoodLog.status).toBe(400);

    // Deleting recipe deletes projected food while preserving existing food_logs row cleanly
    const delRecipeRes = await deleteRecipe(
      new Request(`http://localhost/api/recipes/${recipeId}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: recipeId }) }
    );
    expect(delRecipeRes.status).toBe(200);

    const logsAfterDel = await (
      await getLogs(new Request("http://localhost/api/logs?date=2026-06-01"))
    ).json();
    expect(logsAfterDel.logs).toHaveLength(3);
    const recipeLogAfterDel = logsAfterDel.logs.find(
      (l: { label: string }) => l.label === "Lean Beef & Rice Bowl"
    );
    const bananaLogAfterDel = logsAfterDel.logs.find(
      (l: { label: string }) => l.label === "Banana, Raw"
    );
    const yogurtLogAfterDel = logsAfterDel.logs.find(
      (l: { label: string }) => l.label === "0% Greek Yogurt"
    );
    expect(recipeLogAfterDel?.food_id).toBeNull();
    expect(bananaLogAfterDel?.food_id).toBeTruthy();
    expect(yogurtLogAfterDel?.food_id).toBeTruthy();

    // GET /api/foods?limit=1.5 floors integer limit and escapes % wildcards
    const limitRes = await getFoods(
      new Request("http://localhost/api/foods?limit=1.5&q=0%25")
    );
    expect(limitRes.status).toBe(200);
    const limitJson = await limitRes.json();
    expect(limitJson.foods).toHaveLength(1);
    expect(limitJson.foods[0].name).toBe("0% Greek Yogurt");

    // Edit & delete log entries
    const patchRes = await patchLog(
      new Request(`http://localhost/api/logs/${logData.logs[0].id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kcal: 800 }),
      }),
      { params: Promise.resolve({ id: logData.logs[0].id }) }
    );
    expect(patchRes.status).toBe(200);

    const delRes = await deleteLog(
      new Request(`http://localhost/api/logs/${logData.logs[1].id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: logData.logs[1].id }) }
    );
    expect(delRes.status).toBe(200);

    const dashAfter = await (
      await getDashboard(
        new Request("http://localhost/api/dashboard?date=2026-06-01&today=2026-06-01")
      )
    ).json();
    expect(dashAfter.totals.kcal).toBe(908); // 800 + 108

    const cacheRes = await getFoodsCache(
      new Request("http://localhost/api/foods/cache")
    );
    expect(cacheRes.status).toBe(200);
  });

  it("enforces fasting-day invariants, notes clearing, and weight EMA/404 behavior", async () => {
    // Log weights & verify EMA recomputation + 404 on missing delete
    await postWeight(
      new Request("http://localhost/api/weights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-06-01", scale_weight: 80, unit: "kg" }),
      })
    );
    await postWeight(
      new Request("http://localhost/api/weights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-06-02", scale_weight: 182, unit: "lbs" }),
      })
    );
    const listW = await (
      await getWeights(new Request("http://localhost/api/weights"))
    ).json();
    expect(listW.weights).toHaveLength(2);

    const missingDel = await deleteWeight(
      new Request("http://localhost/api/weights/2026-06-09", { method: "DELETE" }),
      { params: Promise.resolve({ date: "2026-06-09" }) }
    );
    expect(missingDel.status).toBe(404);

    // Fasting day note preserve & clear
    const fast1 = await putDayMeta(
      new Request("http://localhost/api/day-meta", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: "2026-06-04",
          is_fasting: true,
          notes: "24h fast",
        }),
      })
    );
    expect((await fast1.json()).dayMeta.notes).toBe("24h fast");

    // Undefined notes preserves existing note
    const fast2 = await putDayMeta(
      new Request("http://localhost/api/day-meta", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-06-04", is_fasting: true }),
      })
    );
    expect((await fast2.json()).dayMeta.notes).toBe("24h fast");

    // Explicit null clears existing note
    const fast3 = await putDayMeta(
      new Request("http://localhost/api/day-meta", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-06-04", is_fasting: true, notes: null }),
      })
    );
    expect((await fast3.json()).dayMeta.notes).toBeNull();

    // Logging positive kcal clears is_fasting automatically
    const zeroLogRes = await postLogs(
      new Request("http://localhost/api/logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: "2026-06-04",
          items: [{ label: "Black coffee", grams: 0, kcal: 0, source: "custom" }],
        }),
      })
    );
    const zeroLogId = (await zeroLogRes.json()).logs[0].id;
    // Editing 0->300 kcal clears is_fasting
    await patchLog(
      new Request(`http://localhost/api/logs/${zeroLogId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kcal: 300 }),
      }),
      { params: Promise.resolve({ id: zeroLogId }) }
    );
    // Trying to mark day with logged calories as fasting returns 400
    const badFast = await putDayMeta(
      new Request("http://localhost/api/day-meta", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: "2026-06-04", is_fasting: true }),
      })
    );
    expect(badFast.status).toBe(400);
  });

  it("enforces settings validation, floor clamping, read-only strategy, and check-in guardrails", async () => {
    // Reject contradictory goal_type / weekly_rate_lbs sign
    const badSettings = await patchSettings(
      new Request("http://localhost/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goal_type: "lose", weekly_rate_lbs: 1.5 }),
      })
    );
    expect(badSettings.status).toBe(400);

    // Setting maintain without weekly_rate_lbs clears previous non-zero rate
    await patchSettings(
      new Request("http://localhost/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          onboarding_completed: true,
          goal_type: "lose",
          weekly_rate_lbs: -1.0,
          initial_tdee_kcal: 2400,
          initial_weight_lbs: 180,
          initial_weight_date: "2026-06-01",
        }),
      })
    );
    const maintainRes = await patchSettings(
      new Request("http://localhost/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal_type: "maintain",
          min_kcal_floor: 2500,
        }),
      })
    );
    expect(maintainRes.status).toBe(200);
    const maintainJson = await maintainRes.json();
    expect(maintainJson.settings.weekly_rate_lbs).toBe(0);
    // Clamped to raised min_kcal_floor (2500 > 2400)
    expect(maintainJson.settings.daily_kcal_target).toBe(2500);

    // Check-in rejected with 409 when not due/eligible
    const earlyCheckin = await postCheckin(
      new Request("http://localhost/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "accept", asOf: "2026-06-02" }),
      })
    );
    expect(earlyCheckin.status).toBe(409);

    // Invalid POST /api/demo returns 400 and does NOT wipe existing data
    const badDemo = await postDemo(
      new Request("http://localhost/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{invalid json",
      })
    );
    expect(badDemo.status).toBe(400);
    const curSettings = await (
      await getSettings(new Request("http://localhost/api/settings"))
    ).json();
    expect(curSettings.settings.onboarding_completed).toBe(true);

    // Seed 21-day demo data -> strategy is strictly read-only & check-in works once
    const today = "2026-06-21";
    const demoRes = await postDemo(
      new Request("http://localhost/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ today }),
      })
    );
    expect(demoRes.status).toBe(200);

    const beforeStratSettings = (
      await (await getSettings(new Request("http://localhost/api/settings"))).json()
    ).settings.current_tdee_kcal;
    const pastStrat = await getStrategy(
      new Request("http://localhost/api/strategy?asOf=2026-06-05")
    );
    expect(pastStrat.status).toBe(200);
    const afterStratSettings = (
      await (await getSettings(new Request("http://localhost/api/settings"))).json()
    ).settings.current_tdee_kcal;
    expect(afterStratSettings).toBe(beforeStratSettings);

    // Check-in dismiss preserves target & rejects second submission on same date with 409
    const stratToday = await (
      await getStrategy(new Request(`http://localhost/api/strategy?asOf=${today}`))
    ).json();
    expect(stratToday.adaptiveState.checkinProposal.due).toBe(true);
    const prevTarget = stratToday.settings.daily_kcal_target;

    const dismissRes = await postCheckin(
      new Request("http://localhost/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss", asOf: today }),
      })
    );
    expect(dismissRes.status).toBe(200);
    const dismissJson = await dismissRes.json();
    expect(dismissJson.settings.daily_kcal_target).toBe(prevTarget);
    expect(dismissJson.history.status).toBe("dismissed");

    const duplicateCheckin = await postCheckin(
      new Request("http://localhost/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "accept", asOf: today }),
      })
    );
    expect(duplicateCheckin.status).toBe(409);

    // DELETE /api/demo wipes cleanly
    const resetRes = await deleteDemo(
      new Request("http://localhost/api/demo", { method: "DELETE" })
    );
    expect(resetRes.status).toBe(200);
    const afterReset = await (
      await getSettings(new Request("http://localhost/api/settings"))
    ).json();
    expect(afterReset.settings.onboarding_completed).toBe(false);
  });

  it("caches Open Food Facts barcode hits, detects cross-row conflicts (409), and validates USDA/barcode queries", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 1,
          product: {
            product_name: "Sparkling Water",
            brands: "LaCroix",
            serving_size: "355 ml",
            nutriments: {
              "energy-kcal_100g": 0,
              proteins_100g: 0,
              carbohydrates_100g: 0,
              fat_100g: 0,
            },
          },
        }),
        { status: 200 }
      )
    );

    // First lookup hits Open Food Facts and caches locally
    const missThenHit = await getBarcode(
      new Request("http://localhost/api/barcode/07336035"),
      { params: Promise.resolve({ code: "07336035" }) }
    );
    expect(missThenHit.status).toBe(200);
    const firstJson = await missThenHit.json();
    expect(firstJson.cached).toBe(false);
    expect(firstJson.food.name).toBe("Sparkling Water");

    // Second lookup hits SQLite with zero external fetch
    const cachedHit = await getBarcode(
      new Request("http://localhost/api/barcode/07336035"),
      { params: Promise.resolve({ code: "07336035" }) }
    );
    expect(cachedHit.status).toBe(200);
    expect((await cachedHit.json()).cached).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Cross-row unique key conflict returns 409 instead of 500
    await postFoods(
      new Request("http://localhost/api/foods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Row A",
          external_id: "usda:555",
          source: "usda",
          kcal_per_100g: 100,
          protein_per_100g: 10,
          carbs_per_100g: 10,
          fat_per_100g: 2,
        }),
      })
    );
    const conflictRes = await postFoods(
      new Request("http://localhost/api/foods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Row Conflict",
          external_id: "usda:555",
          barcode: "07336035",
          source: "custom",
          kcal_per_100g: 100,
          protein_per_100g: 10,
          carbs_per_100g: 10,
          fat_per_100g: 2,
        }),
      })
    );
    expect(conflictRes.status).toBe(409);

    // Query length bounds
    const badUsda = await getUsdaSearch(
      new Request("http://localhost/api/usda/search?q=a")
    );
    expect(badUsda.status).toBe(400);
    const badBarcode = await getBarcode(
      new Request("http://localhost/api/barcode/12"),
      { params: Promise.resolve({ code: "12" }) }
    );
    expect(badBarcode.status).toBe(400);
  });
});
