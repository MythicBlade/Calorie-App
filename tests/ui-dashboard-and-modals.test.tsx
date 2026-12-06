// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getLocalToday } from "@/lib/date";
import { clearLocalCache, putLocalFood } from "@/lib/local-cache";
import type {
  FoodLogRecord,
  FoodRecord,
  RecipeRecord,
  UserSettings,
} from "@/lib/types";
import { AppProvider } from "@/components/AppContext";
import { AppShell } from "@/components/AppShell";
import { DashboardView } from "@/components/DashboardView";
import { ThemeProvider } from "@/components/ThemeProvider";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const html5QrControl: {
  startImpl: (
    cam: unknown,
    cfg: unknown,
    onSuccess: (decoded: string) => void
  ) => Promise<void>;
  stopCalls: number;
  clearCalls: number;
} = {
  startImpl: async () => {},
  stopCalls: 0,
  clearCalls: 0,
};

vi.mock("html5-qrcode", () => ({
  Html5Qrcode: class MockHtml5Qrcode {
    async start(
      cam: unknown,
      cfg: unknown,
      onSuccess: (decoded: string) => void
    ) {
      await html5QrControl.startImpl(cam, cfg, onSuccess);
    }
    async stop() {
      html5QrControl.stopCalls += 1;
    }
    clear() {
      html5QrControl.clearCalls += 1;
    }
  },
}));

function makeSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  const today = getLocalToday();
  return {
    user_id: "default-user",
    onboarding_completed: true,
    goal_type: "lose",
    weekly_rate_lbs: -1,
    goal_weight_lbs: 170,
    protein_target_g: 150,
    carb_fat_ratio: 0.55,
    current_tdee_kcal: 2400,
    initial_tdee_kcal: 2400,
    daily_kcal_target: 1900,
    min_kcal_floor: 1200,
    weight_unit: "lbs",
    last_checkin_date: today,
    tdee_start_date: today,
    updated_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeFood(overrides: Partial<FoodRecord> = {}): FoodRecord {
  return {
    id: "food-chicken",
    user_id: "default-user",
    name: "Chicken Breast",
    brand: null,
    barcode: null,
    external_id: "usda-171077",
    source: "usda",
    recipe_id: null,
    serving_grams: 100,
    serving_label: "100 g",
    kcal_per_100g: 165,
    protein_per_100g: 31,
    carbs_per_100g: 0,
    fat_per_100g: 3.6,
    use_count: 5,
    last_used_at: "2026-05-01T09:00:00.000Z",
    created_at: "2026-05-01T09:00:00.000Z",
    ...overrides,
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.pathname + input.search;
  return input.url;
}

describe("UI: Theme, Passcode Unlock, Dashboard, Onboarding & Fast Add Modals", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    html5QrControl.startImpl = async () => {};
    html5QrControl.stopCalls = 0;
    html5QrControl.clearCalls = 0;
    await clearLocalCache();
  });

  afterEach(async () => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    await clearLocalCache();
  });

  it("toggles light/dark theme via AppShell button and persists selection in localStorage and DOM attribute", async () => {
    const today = getLocalToday();
    globalThis.fetch = vi.fn(async (input) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) {
        return jsonRes({ foods: [], recipes: [] });
      }
      if (url.startsWith("/api/dashboard")) {
        return jsonRes({
          date: today,
          today,
          logs: [],
          dayMeta: { user_id: "default-user", date: today, is_fasting: false, notes: null },
          totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
          settings: makeSettings(),
          macroTargets: { kcal: 1900, protein_g: 150, carbs_g: 179, fat_g: 65 },
          checkinDue: false,
          estimatedTdeeKcal: 2400,
        });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <AppShell>
            <DashboardView />
          </AppShell>
        </AppProvider>
      </ThemeProvider>
    );

    const toggleBtn = await screen.findByRole("button", {
      name: /switch to dark theme/i,
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    await user.click(toggleBtn);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(localStorage.getItem("macropulse_theme")).toBe("dark");
    expect(
      screen.getByRole("button", { name: /switch to light theme/i })
    ).toBeTruthy();
  });

  it("shows Retry on dashboard network error, triggers passcode unlock overlay on 401, and recovers cleanly", async () => {
    const today = getLocalToday();
    let mode: "error" | "locked" | "ready" = "error";
    const unlockAttempts: string[] = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/auth/unlock") && init?.method === "POST") {
        const parsed = JSON.parse(String(init.body)) as { passcode: string };
        unlockAttempts.push(parsed.passcode);
        if (parsed.passcode !== "secret-pass") {
          return jsonRes({ error: "Invalid passcode." }, 401);
        }
        mode = "ready";
        return jsonRes({ ok: true });
      }
      if (url.startsWith("/api/foods/cache")) {
        if (mode === "locked") return jsonRes({ error: "Unauthorized" }, 401);
        return jsonRes({ foods: [], recipes: [] });
      }
      if (url.startsWith("/api/dashboard")) {
        if (mode === "error") {
          return jsonRes({ error: "Upstream SQLite timeout" }, 500);
        }
        if (mode === "locked") {
          return jsonRes({ error: "Passcode required" }, 401);
        }
        return jsonRes({
          date: today,
          today,
          logs: [],
          dayMeta: { user_id: "default-user", date: today, is_fasting: false, notes: null },
          totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
          settings: makeSettings(),
          macroTargets: { kcal: 1900, protein_g: 150, carbs_g: 179, fat_g: 65 },
          checkinDue: true,
          estimatedTdeeKcal: 2400,
        });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <AppShell>
            <DashboardView />
          </AppShell>
        </AppProvider>
      </ThemeProvider>
    );

    expect(await screen.findByText(/upstream sqlite timeout/i)).toBeTruthy();
    mode = "locked";
    await user.click(screen.getByRole("button", { name: /^retry$/i }));

    const unlockInput = await screen.findByLabelText(/^passcode$/i);
    await user.type(unlockInput, "wrong");
    await user.click(screen.getByRole("button", { name: /^unlock$/i }));
    expect(await screen.findByText(/invalid passcode/i)).toBeTruthy();

    await user.clear(unlockInput);
    await user.type(unlockInput, "secret-pass");
    await user.click(screen.getByRole("button", { name: /^unlock$/i }));

    expect(unlockAttempts).toEqual(["wrong", "secret-pass"]);
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: /passcode required/i })
      ).toBeNull();
      expect(screen.getByText(/weekly check-in ready/i)).toBeTruthy();
    });
  });

  it("supports Edit Entry proportional scaling, manual macro override preservation, 0g Quick Add anchor, error retention, and fasting toggle", async () => {
    const today = getLocalToday();
    let logs: FoodLogRecord[] = [
      {
        id: "log-chicken",
        user_id: "default-user",
        date: today,
        logged_at: `${today}T12:00:00.000Z`,
        food_id: "food-1",
        label: "Chicken Breast",
        grams: 100,
        kcal: 165,
        protein_g: 31,
        carbs_g: 0,
        fat_g: 3.6,
        source: "usda",
      },
      {
        id: "log-quick",
        user_id: "default-user",
        date: today,
        logged_at: `${today}T13:00:00.000Z`,
        food_id: null,
        label: "Coffee Creamer",
        grams: 0,
        kcal: 50,
        protein_g: 0,
        carbs_g: 6,
        fat_g: 3,
        source: "quick",
      },
    ];
    let isFasting = false;
    let failNextPatch = true;
    const patchedBodies: Array<Record<string, unknown>> = [];
    const deletedIds: string[] = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) return jsonRes({ foods: [], recipes: [] });
      if (url.startsWith("/api/dashboard")) {
        const totals = logs.reduce(
          (acc, l) => ({
            kcal: acc.kcal + l.kcal,
            protein_g: acc.protein_g + l.protein_g,
            carbs_g: acc.carbs_g + l.carbs_g,
            fat_g: acc.fat_g + l.fat_g,
          }),
          { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
        );
        return jsonRes({
          date: today,
          today,
          logs,
          dayMeta: { user_id: "default-user", date: today, is_fasting: isFasting, notes: null },
          totals,
          settings: makeSettings(),
          macroTargets: { kcal: 1900, protein_g: 150, carbs_g: 179, fat_g: 65 },
          checkinDue: false,
          estimatedTdeeKcal: 2400,
        });
      }
      if (url.startsWith("/api/logs/") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (failNextPatch) {
          failNextPatch = false;
          return jsonRes({ error: "Simulated save error" }, 400);
        }
        patchedBodies.push(body);
        const id = url.split("/api/logs/")[1];
        logs = logs.map((l) =>
          l.id === id
            ? {
                ...l,
                label: String(body.label),
                grams: Number(body.grams),
                kcal: Number(body.kcal),
                protein_g: Number(body.protein_g),
                carbs_g: Number(body.carbs_g),
                fat_g: Number(body.fat_g),
              }
            : l
        );
        return jsonRes({ ok: true });
      }
      if (url.startsWith("/api/logs/") && init?.method === "DELETE") {
        const id = url.split("/api/logs/")[1];
        deletedIds.push(id);
        logs = logs.filter((l) => l.id !== id);
        return jsonRes({ ok: true });
      }
      if (url.startsWith("/api/day-meta") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { is_fasting: boolean };
        isFasting = body.is_fasting;
        return jsonRes({ ok: true });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <DashboardView />
        </AppProvider>
      </ThemeProvider>
    );

    // Clicking a logged meal opens Edit Entry
    const chickenRow = await screen.findByText("Chicken Breast");
    await user.click(chickenRow);

    const gramsInput = document.getElementById("edit-log-grams") as HTMLInputElement;
    const kcalInput = document.getElementById("edit-log-kcal") as HTMLInputElement;
    const proteinInput = document.getElementById("edit-log-p") as HTMLInputElement;

    // Fractional grams 150 -> 200 scales kcal & protein; manual macro edit becomes new anchor
    await user.clear(proteinInput);
    await user.type(proteinInput, "40");
    await user.clear(gramsInput);
    await user.type(gramsInput, "50");
    // 40g protein at 100g rescaled to 50g -> 20g protein
    expect(Number(proteinInput.value)).toBeCloseTo(20, 1);

    // Server error keeps modal open and shows error inline
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    expect(await screen.findByText(/simulated save error/i)).toBeTruthy();

    // Retry succeeds and updates total
    await user.clear(gramsInput);
    await user.type(gramsInput, "15.5");
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: /edit entry/i })).toBeNull();
    });
    expect(patchedBodies[0]?.grams).toBe(15.5);

    // Open 0g Quick Add row -> entering "25" keeps 50 kcal across keystrokes, blurs to commit anchor, then 50g doubles it
    await user.click(await screen.findByText("Coffee Creamer"));
    const qGrams = document.getElementById("edit-log-grams") as HTMLInputElement;
    const qKcal = document.getElementById("edit-log-kcal") as HTMLInputElement;
    await user.clear(qGrams);
    await user.type(qGrams, "25");
    expect(qKcal.value).toBe("50");
    fireEvent.blur(qGrams);
    await user.clear(qGrams);
    await user.type(qGrams, "50");
    expect(qKcal.value).toBe("100");

    // Delete both logs so fasting toggle appears
    await user.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(deletedIds).toContain("log-quick"));
    await user.click(await screen.findByText("Chicken Breast"));
    await user.click(screen.getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(deletedIds).toContain("log-chicken"));

    const fastBtn = await screen.findByRole("button", { name: /mark fasting day/i });
    expect(fastBtn.getAttribute("aria-pressed")).toBe("false");
    await user.click(fastBtn);
    await waitFor(() => {
      const activeFastBtn = screen.getByRole("button", {
        name: /fasting day active/i,
      });
      expect(activeFastBtn.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByText(/intentional fast recorded/i)).toBeTruthy();
    });
    void kcalInput;
  });

  it("hydrates OnboardingModal with existing baseline on reopen, converts units cleanly, and validates weight", async () => {
    const today = getLocalToday();
    let settings = makeSettings({
      onboarding_completed: true,
      weight_unit: "lbs",
      goal_weight_lbs: 165,
      protein_target_g: 160,
      current_tdee_kcal: 2550,
    });
    const savedBodies: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) return jsonRes({ foods: [], recipes: [] });
      if (url.startsWith("/api/dashboard")) {
        return jsonRes({
          date: today,
          today,
          logs: [],
          dayMeta: { user_id: "default-user", date: today, is_fasting: false, notes: null },
          totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
          settings,
          macroTargets: { kcal: 2050, protein_g: 160, carbs_g: 195, fat_g: 70 },
          checkinDue: false,
          estimatedTdeeKcal: 2550,
        });
      }
      if (url === "/api/settings" && (!init?.method || init.method === "GET")) {
        return jsonRes({ settings });
      }
      if (url === "/api/settings" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        savedBodies.push(body);
        settings = {
          ...settings,
          weight_unit: (body.weight_unit as "lbs" | "kg") ?? settings.weight_unit,
          goal_weight_lbs:
            body.goal_weight_lbs !== undefined
              ? (body.goal_weight_lbs as number | null)
              : settings.goal_weight_lbs,
        };
        return jsonRes({ settings });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <AppShell>
            <DashboardView />
          </AppShell>
        </AppProvider>
      </ThemeProvider>
    );

    await user.click(await screen.findByLabelText(/open baseline setup/i));
    const goalInput = await screen.findByLabelText(/goal weight/i) as HTMLInputElement;
    await waitFor(() => {
      expect(goalInput.value).toBe("165");
    });

    // Switch unit lbs -> kg updates goal weight accurately (~74.8 kg)
    await user.selectOptions(document.getElementById("ob-unit")!, "kg");
    expect(Number(goalInput.value)).toBeCloseTo(74.8, 1);

    // Negative current weight fails client validation before calling PATCH
    const wtInput = document.getElementById("ob-weight") as HTMLInputElement;
    await user.type(wtInput, "-5");
    await user.click(document.getElementById("onboarding-save-btn")!);
    expect(await screen.findByText(/weight must be greater than zero/i)).toBeTruthy();
    expect(savedBodies).toHaveLength(0);

    // Clearing optional weight on re-edit still saves cleanly without resetting weight log
    await user.clear(wtInput);
    await user.click(document.getElementById("onboarding-save-btn")!);
    await waitFor(() => expect(savedBodies).toHaveLength(1));
    expect(savedBodies[0].weight_unit).toBe("kg");
    expect(savedBodies[0].initial_weight_lbs).toBeUndefined();
  });

  it("supports FastAddModal keyboard navigation, Quick Add submission, and AI tab scaling with macro anchor preservation", async () => {
    const today = getLocalToday();
    const loggedPayloads: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) return jsonRes({ foods: [], recipes: [] });
      if (url.startsWith("/api/dashboard")) {
        return jsonRes({
          date: today,
          today,
          logs: [],
          dayMeta: { user_id: "default-user", date: today, is_fasting: false, notes: null },
          totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
          settings: makeSettings(),
          macroTargets: { kcal: 1900, protein_g: 150, carbs_g: 179, fat_g: 65 },
          checkinDue: false,
          estimatedTdeeKcal: 2400,
        });
      }
      if (url.startsWith("/api/ai/analyze-food") && init?.method === "POST") {
        return jsonRes({
          items: [
            {
              name: "Turkey Chili Bowl",
              estimated_grams: 200,
              kcal: 300,
              protein_g: 28,
              carbs_g: 26,
              fat_g: 8,
              confidence: "high",
            },
          ],
        });
      }
      if (url === "/api/logs" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        loggedPayloads.push(body);
        return jsonRes({ logs: [] }, 201);
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <AppShell>
            <DashboardView />
          </AppShell>
        </AppProvider>
      </ThemeProvider>
    );

    await user.click(await screen.findByLabelText(/^add food$/i));
    const searchTab = document.getElementById("add-tab-search")!;
    searchTab.focus();
    fireEvent.keyDown(searchTab, { key: "ArrowRight" });
    expect(document.getElementById("add-tab-ai")?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(document.getElementById("add-tab-ai")!, { key: "ArrowRight" });
    expect(document.getElementById("add-tab-quick")?.getAttribute("aria-selected")).toBe("true");

    // Quick Add validation -> submit
    await user.click(document.getElementById("quick-add-submit")!);
    expect(await screen.findByText(/enter a valid calorie amount/i)).toBeTruthy();
    await user.type(document.getElementById("quick-label")!, "Protein Coffee");
    await user.type(document.getElementById("quick-kcal")!, "140");
    await user.type(document.getElementById("quick-protein")!, "20");
    await user.click(document.getElementById("quick-add-submit")!);

    await waitFor(() => expect(loggedPayloads).toHaveLength(1));
    expect(localStorage.getItem("macropulse_last_add_tab")).toBe("quick");

    // Reopen remembers "quick", switch to AI tab, analyze, adjust protein anchor, rescale grams
    await user.click(screen.getByLabelText(/^add food$/i));
    expect(document.getElementById("add-tab-quick")?.getAttribute("aria-selected")).toBe("true");
    await user.click(document.getElementById("add-tab-ai")!);

    await user.type(document.getElementById("ai-meal-text")!, "1/4 pot turkey chili");
    await user.click(document.getElementById("ai-analyze-submit")!);

    const gramsField = (await waitFor(
      () => document.querySelector('[id^="ai-g-"]') as HTMLInputElement
    ));
    const proteinField = document.querySelector('[id^="ai-p-"]') as HTMLInputElement;
    // Edit protein from 28 -> 40 at 200g anchor, then change grams 200 -> 100 => protein becomes 20
    await user.clear(proteinField);
    await user.type(proteinField, "40");
    await user.clear(gramsField);
    await user.type(gramsField, "100");
    expect(Number(proteinField.value)).toBeCloseTo(20, 1);

    await user.click(document.getElementById("ai-confirm-log-btn")!);
    await waitFor(() => expect(loggedPayloads).toHaveLength(2));
    const secondItems = loggedPayloads[1].items as Array<Record<string, unknown>>;
    expect(secondItems[0].grams).toBe(100);
    expect(secondItems[0].protein_g).toBe(20);
  });

  it("handles BarcodeTab camera unmount-while-starting, duplicate scan dedup, and 404 custom fallback", async () => {
    const today = getLocalToday();
    let releaseStart!: () => void;
    let triggerScan!: (code: string) => void;
    let lookupRequests = 0;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) return jsonRes({ foods: [], recipes: [] });
      if (url.startsWith("/api/dashboard")) {
        return jsonRes({
          date: today,
          today,
          logs: [],
          dayMeta: { user_id: "default-user", date: today, is_fasting: false, notes: null },
          totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
          settings: makeSettings(),
          macroTargets: { kcal: 1900, protein_g: 150, carbs_g: 179, fat_g: 65 },
          checkinDue: false,
          estimatedTdeeKcal: 2400,
        });
      }
      if (url.startsWith("/api/barcode/")) {
        lookupRequests += 1;
        return jsonRes({ error: "Not found" }, 404);
      }
      if (url === "/api/foods" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonRes({
          food: makeFood({
            id: "food-custom-bc",
            name: String(body.name),
            barcode: String(body.barcode),
            source: "custom",
            kcal_per_100g: Number(body.kcal_per_100g),
          }),
        });
      }
      return jsonRes({});
    }) as typeof fetch;

    // Case 1: Close modal BEFORE pending Html5Qrcode.start() resolves -> stop() + clear() run cleanly
    html5QrControl.startImpl = async (_cam, _cfg, onSuccess) => {
      triggerScan = onSuccess;
      await new Promise<void>((resolve) => {
        releaseStart = resolve;
      });
    };

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <AppShell>
            <DashboardView />
          </AppShell>
        </AppProvider>
      </ThemeProvider>
    );

    await user.click(await screen.findByLabelText(/^add food$/i));
    await user.click(document.getElementById("add-tab-barcode")!);
    await user.click(document.getElementById("start-camera-btn")!);
    await waitFor(() => expect(releaseStart).toBeTypeOf("function"));

    // Escape closes modal while camera permission/start is still pending
    fireEvent.keyDown(window, { key: "Escape" });
    releaseStart();
    await waitFor(() => {
      expect(html5QrControl.stopCalls).toBeGreaterThanOrEqual(1);
    });

    // Case 2: Reopen camera, fire duplicate scan callback twice -> only ONE lookup fires -> 404 fallback renders
    const beforeStops = html5QrControl.stopCalls;
    html5QrControl.startImpl = async (_cam, _cfg, onSuccess) => {
      triggerScan = onSuccess;
    };
    await user.click(screen.getByLabelText(/^add food$/i));
    await user.click(document.getElementById("start-camera-btn")!);
    await waitFor(() => expect(triggerScan).toBeTypeOf("function"));

    triggerScan("012345678905");
    triggerScan("012345678905");

    await waitFor(() => {
      expect(screen.getByText(/barcode 012345678905 not found/i)).toBeTruthy();
      expect(html5QrControl.stopCalls).toBeGreaterThan(beforeStops);
    });
    expect(lookupRequests).toBe(1);

    await user.type(document.getElementById("custom-bc-name")!, "Quest Bar");
    await user.type(document.getElementById("custom-bc-kcal")!, "320");
    await user.click(screen.getByRole("button", { name: /save custom food/i }));

    expect(await screen.findByText("Quest Bar")).toBeTruthy();
    expect(document.getElementById("barcode-log-btn")).toBeTruthy();
  });

  it("handles SearchTab stale USDA clearing and RecipeBuilder Enter-on-barcode non-submission, scaling, save & delete", async () => {
    const today = getLocalToday();
    const cachedFood = makeFood();
    await putLocalFood(cachedFood);

    let recipeList: RecipeRecord[] = [
      {
        id: "rec-existing",
        user_id: "default-user",
        name: "Existing Chili",
        total_cooked_grams: 1000,
        total_servings: 4,
        ingredients: [
          {
            id: "ing-1",
            food_id: cachedFood.id,
            name: "Chicken Breast",
            grams: 500,
            kcal: 825,
            protein_g: 155,
            carbs_g: 0,
            fat_g: 18,
          },
        ],
        total_kcal: 825,
        total_protein_g: 155,
        total_carbs_g: 0,
        total_fat_g: 18,
        food_id: "food-rec-existing",
        created_at: "2026-05-01T08:00:00.000Z",
        updated_at: "2026-05-01T08:00:00.000Z",
      },
    ];
    let postRecipeCount = 0;
    let deletedRecipeId: string | null = null;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) {
        const projectedFoods: FoodRecord[] = recipeList.map((r) =>
          makeFood({
            id: r.food_id || `food-${r.id}`,
            name: r.name,
            source: "recipe",
            recipe_id: r.id,
          })
        );
        return jsonRes({ foods: [cachedFood, ...projectedFoods], recipes: recipeList });
      }
      if (url.startsWith("/api/dashboard")) {
        return jsonRes({
          date: today,
          today,
          logs: [],
          dayMeta: { user_id: "default-user", date: today, is_fasting: false, notes: null },
          totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
          settings: makeSettings(),
          macroTargets: { kcal: 1900, protein_g: 150, carbs_g: 179, fat_g: 65 },
          checkinDue: false,
          estimatedTdeeKcal: 2400,
        });
      }
      if (url.startsWith("/api/usda/search")) {
        return jsonRes({
          foods: [
            {
              external_id: "usda-999",
              name: "Atlantic Salmon",
              brand: null,
              source: "usda",
              serving_grams: 100,
              serving_label: "100 g",
              kcal_per_100g: 208,
              protein_per_100g: 20,
              carbs_per_100g: 0,
              fat_per_100g: 13,
            },
          ],
        });
      }
      if (url.startsWith("/api/barcode/4006381333931")) {
        return jsonRes({
          food: makeFood({
            id: "food-oats",
            name: "Rolled Oats",
            barcode: "4006381333931",
            source: "off",
            serving_grams: 50,
            kcal_per_100g: 380,
            protein_per_100g: 13,
            carbs_per_100g: 68,
            fat_per_100g: 7,
          }),
        });
      }
      if (url === "/api/recipes" && init?.method === "POST") {
        postRecipeCount += 1;
        return jsonRes({ recipe: recipeList[0] }, 201);
      }
      if (url.startsWith("/api/recipes/") && init?.method === "DELETE") {
        deletedRecipeId = url.split("/api/recipes/")[1];
        recipeList = [];
        return jsonRes({ ok: true });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <AppShell>
            <DashboardView />
          </AppShell>
        </AppProvider>
      </ThemeProvider>
    );

    await user.click(await screen.findByLabelText(/^add food$/i));
    await user.click(document.getElementById("add-tab-search")!);

    // Search USDA then edit query -> stale USDA results disappear immediately
    const searchInput = document.getElementById("food-search-input")!;
    await user.type(searchInput, "salmon");
    await user.click(document.getElementById("usda-search-btn")!);
    expect(await screen.findByText("Atlantic Salmon")).toBeTruthy();

    await user.type(searchInput, "x");
    await waitFor(() => {
      expect(screen.queryByText("Atlantic Salmon")).toBeNull();
    });

    // Open New Recipe Builder -> press Enter inside barcode field adds ingredient, does NOT save recipe
    await user.click(document.getElementById("new-recipe-btn")!);
    const bcInput = document.getElementById("recipe-barcode-input")!;
    await user.type(bcInput, "4006381333931{Enter}");

    expect(await screen.findByText("Rolled Oats")).toBeTruthy();
    expect(postRecipeCount).toBe(0);

    // Inline gram edit blurs and scales Rolled Oats from 50g -> 100g (190 kcal -> 380 kcal)
    const ingGramsInput = screen.getByLabelText("Grams for Rolled Oats") as HTMLInputElement;
    await user.clear(ingGramsInput);
    await user.type(ingGramsInput, "100");
    fireEvent.blur(ingGramsInput);
    await waitFor(() => {
      expect(
        within(document.getElementById("fast-add-tabpanel")!).getAllByText(
          /380 kcal/
        ).length
      ).toBeGreaterThanOrEqual(2);
    });

    // Save recipe with cooked weight
    await user.type(document.getElementById("recipe-name")!, "Oat Bowl");
    await user.type(document.getElementById("recipe-cooked-grams")!, "300");
    await user.click(document.getElementById("save-recipe-btn")!);
    await waitFor(() => expect(postRecipeCount).toBe(1));

    // Clear query, switch to Recipes filter, open Edit existing recipe, two-click Delete
    await user.clear(document.getElementById("food-search-input")!);
    await user.click(document.getElementById("search-filter-recipes")!);
    const editRecipeBtn = await screen.findByRole("button", {
      name: /edit recipe existing chili/i,
    });
    await user.click(editRecipeBtn);
    await user.click(await screen.findByRole("button", { name: /^delete$/i }));
    await user.click(await screen.findByRole("button", { name: /confirm delete/i }));
    await waitFor(() => expect(deletedRecipeId).toBe("rec-existing"));
  });

  it("covers Onboarding Mifflin-St Jeor estimator + demo loader, Dashboard date nav + Escape edit dialog, SearchTab USDA log, and RecipeBuilder AI paste + edit", async () => {
    const today = getLocalToday();
    const cachedFood = makeFood();
    await putLocalFood(cachedFood);

    const existingRecipe: RecipeRecord = {
      id: "rec-edit-1",
      user_id: "default-user",
      name: "V1 Soup",
      total_cooked_grams: 800,
      total_servings: 4,
      ingredients: [
        {
          id: "ing-soup-1",
          food_id: cachedFood.id,
          name: "Chicken Breast",
          grams: 400,
          kcal: 660,
          protein_g: 124,
          carbs_g: 0,
          fat_g: 14.4,
        },
      ],
      total_kcal: 660,
      total_protein_g: 124,
      total_carbs_g: 0,
      total_fat_g: 14.4,
      food_id: "food-rec-edit-1",
      created_at: "2026-05-01T08:00:00.000Z",
      updated_at: "2026-05-01T08:00:00.000Z",
    };

    const dashboardDates: string[] = [];
    const loggedBodies: Array<Record<string, unknown>> = [];
    const patchedRecipes: Array<Record<string, unknown>> = [];
    let demoCalls = 0;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) {
        return jsonRes({
          foods: [
            cachedFood,
            makeFood({
              id: "food-rec-edit-1",
              name: "V1 Soup",
              source: "recipe",
              recipe_id: "rec-edit-1",
            }),
          ],
          recipes: [existingRecipe],
        });
      }
      if (url.startsWith("/api/dashboard")) {
        const parsed = new URL(url, "http://localhost");
        const dateParam = parsed.searchParams.get("date") || today;
        dashboardDates.push(dateParam);
        return jsonRes({
          date: dateParam,
          today,
          logs: [
            {
              id: "log-nav-1",
              user_id: "default-user",
              date: dateParam,
              logged_at: `${dateParam}T11:00:00.000Z`,
              food_id: cachedFood.id,
              label: "Chicken Breast",
              grams: 100,
              kcal: 165,
              protein_g: 31,
              carbs_g: 0,
              fat_g: 3.6,
              source: "usda",
            },
          ],
          dayMeta: { user_id: "default-user", date: dateParam, is_fasting: false, notes: null },
          totals: { kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6 },
          settings: makeSettings({ onboarding_completed: false }),
          macroTargets: { kcal: 1900, protein_g: 150, carbs_g: 179, fat_g: 65 },
          checkinDue: false,
          estimatedTdeeKcal: 2400,
        });
      }
      if (url === "/api/settings") {
        return jsonRes({ settings: makeSettings({ onboarding_completed: false }) });
      }
      if (url === "/api/demo" && init?.method === "POST") {
        demoCalls += 1;
        return jsonRes({ ok: true });
      }
      if (url.startsWith("/api/usda/search")) {
        return jsonRes({
          foods: [
            {
              external_id: "usda-200",
              name: "Sweet Potato",
              brand: null,
              source: "usda",
              serving_grams: 130,
              serving_label: "1 medium",
              kcal_per_100g: 86,
              protein_per_100g: 1.6,
              carbs_per_100g: 20.1,
              fat_per_100g: 0.1,
            },
          ],
        });
      }
      if (url === "/api/logs" && init?.method === "POST") {
        loggedBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonRes({ logs: [] }, 201);
      }
      if (url === "/api/ai/parse-recipe" && init?.method === "POST") {
        return jsonRes({
          suggested_name: "AI Parsed V2 Soup",
          estimated_cooked_grams: 950,
          ingredients: [
            {
              name: "Carrots",
              grams: 150,
              kcal: 62,
              protein_g: 1.4,
              carbs_g: 14.4,
              fat_g: 0.4,
            },
          ],
        });
      }
      if (url === "/api/recipes/rec-edit-1" && init?.method === "PATCH") {
        patchedRecipes.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonRes({ recipe: existingRecipe });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <AppProvider>
          <AppShell>
            <DashboardView />
          </AppShell>
        </AppProvider>
      </ThemeProvider>
    );

    // Open OnboardingModal via #open-setup-btn; test Mifflin-St Jeor estimator & 0.8g/lb shortcut & demo button
    await user.click(await screen.findByLabelText(/open baseline setup/i));
    const tdeeField = (await screen.findByLabelText(/starting expenditure/i)) as HTMLInputElement;
    await user.click(screen.getByRole("button", { name: /estimate/i }));
    await user.selectOptions(screen.getByLabelText(/biological sex/i), "female");
    await user.selectOptions(screen.getByLabelText(/activity level/i), "1.375");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));
    expect(Number(tdeeField.value)).toBeLessThan(2300);

    await user.click(screen.getByRole("button", { name: /0\.8g\/lb/i }));
    expect((document.getElementById("ob-protein") as HTMLInputElement).value).toBe("144");

    await user.click(document.getElementById("onboarding-demo-btn")!);
    await waitFor(() => expect(demoCalls).toBe(1));

    // Date navigation updates requested dashboard date; Escape closes Edit Entry dialog
    await user.click(document.getElementById("prev-day-btn")!);
    await waitFor(() => expect(dashboardDates.length).toBeGreaterThanOrEqual(2));
    expect(dashboardDates[dashboardDates.length - 1]).not.toBe(today);

    await user.click(await screen.findByText("Chicken Breast"));
    expect(screen.getByRole("heading", { name: /edit entry/i })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: /edit entry/i })).toBeNull();
    });

    // SearchTab USDA expand + PortionLogger log
    await user.click(screen.getByLabelText(/^add food$/i));
    await user.click(document.getElementById("add-tab-search")!);
    await user.type(document.getElementById("food-search-input")!, "sweet potato");
    await user.click(document.getElementById("usda-search-btn")!);
    await user.click(await screen.findByText("Sweet Potato"));
    await user.click(screen.getByRole("button", { name: /^log$/i }));
    await waitFor(() => expect(loggedBodies).toHaveLength(1));

    // Reopen, edit existing recipe V1 Soup with AI paste & manual ingredient -> PATCH /api/recipes/rec-edit-1
    await user.click(screen.getByLabelText(/^add food$/i));
    await user.clear(document.getElementById("food-search-input")!);
    await user.click(document.getElementById("search-filter-recipes")!);
    await user.click(await screen.findByRole("button", { name: /edit recipe v1 soup/i }));

    await user.type(document.getElementById("recipe-paste-ai")!, "150g carrots");
    await user.click(screen.getByRole("button", { name: /parse ingredients with ai/i }));
    expect(await screen.findByText("Carrots")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /manual ingredient/i }));
    await user.type(document.getElementById("manual-ing-name")!, "Olive Oil");
    await user.type(screen.getByLabelText("Manual ingredient kcal"), "120");
    await user.click(screen.getByRole("button", { name: /^add ingredient$/i }));
    expect(screen.getByText("Olive Oil")).toBeTruthy();

    await user.click(document.getElementById("save-recipe-btn")!);
    await waitFor(() => expect(patchedRecipes).toHaveLength(1));
  });
});
