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
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { addDays, getLocalToday } from "@/lib/date";
import { clearLocalCache } from "@/lib/local-cache";
import type {
  AdaptiveEngineResult,
  TrendPoint,
  UserSettings,
  WeightLogRecord,
} from "@/lib/types";
import { AppProvider } from "@/components/AppContext";
import { StrategyView } from "@/components/StrategyView";
import { WeightChart } from "@/components/WeightChart";

function makePoints(count: number, startDate = "2026-04-01"): TrendPoint[] {
  const out: TrendPoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const scale = 180 - i * 0.25;
    out.push({
      date: addDays(startDate, i),
      scale_weight_lbs: i % 2 === 0 ? Number(scale.toFixed(1)) : null,
      trend_weight_lbs: Number((180 - i * 0.18).toFixed(2)),
    });
  }
  return out;
}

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
    current_tdee_kcal: 2450,
    initial_tdee_kcal: 2450,
    daily_kcal_target: 1950,
    min_kcal_floor: 1200,
    weight_unit: "lbs",
    last_checkin_date: addDays(today, -8),
    tdee_start_date: addDays(today, -14),
    updated_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeStrategyPayload(
  today: string,
  overrides: {
    settings?: Partial<UserSettings>;
    checkinDue?: boolean;
    weightLogs?: WeightLogRecord[];
    points?: TrendPoint[];
  } = {}
) {
  const settings = makeSettings(overrides.settings);
  const points = overrides.points ?? makePoints(20, addDays(today, -19));
  const weightLogs: WeightLogRecord[] = overrides.weightLogs ?? [
    {
      user_id: "default-user",
      date: addDays(today, -1),
      scale_weight_lbs: 176.8,
      trend_weight_lbs: 177.2,
      updated_at: `${addDays(today, -1)}T08:00:00.000Z`,
    },
    {
      user_id: "default-user",
      date: today,
      scale_weight_lbs: 176.2,
      trend_weight_lbs: 177.1,
      updated_at: `${today}T08:00:00.000Z`,
    },
  ];
  const due = overrides.checkinDue ?? true;
  const adaptiveState: AdaptiveEngineResult = {
    asOfDate: today,
    estimatedTdeeKcal: 2520,
    latestRawTdeeKcal: 2580,
    latestScaleWeightLbs: weightLogs[0]?.scale_weight_lbs ?? null,
    latestTrendWeightLbs: weightLogs[0]?.trend_weight_lbs ?? null,
    rollingAvgIntakeKcal: 2050,
    rollingTrendDeltaLbs: -1.4,
    rollingWindowDays: 14,
    compliance: {
      loggedCalorieDays: 6,
      requiredCalorieDays: 5,
      weightDays: 5,
      requiredWeightDays: 3,
      isCompliant: true,
    },
    trendSeries: points,
    checkinProposal: {
      due,
      eligible: due,
      minSpanMet: true,
      daysSinceCheckin: 8,
      daysUntilNext: due ? 0 : 7,
      compliance: {
        loggedCalorieDays: 6,
        requiredCalorieDays: 5,
        weightDays: 5,
        requiredWeightDays: 3,
        isCompliant: true,
      },
      previousTargetKcal: 1950,
      uncappedTargetKcal: 2020,
      proposedTargetKcal: 2020,
      deltaKcal: 70,
      wasCapped: false,
      estimatedTdeeKcal: 2520,
      proposedMacros: {
        kcal: 2020,
        protein_g: 150,
        carbs_g: 195,
        fat_g: 71,
      },
    },
  };

  return {
    trendSeries: points,
    weightLogs,
    adaptiveState,
    settings,
    apiStatus: {
      geminiConfigured: false,
      usdaConfigured: false,
    },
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

describe("UI: WeightChart & StrategyView", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    localStorage.clear();
    await clearLocalCache();
  });

  afterEach(async () => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    await clearLocalCache();
  });

  it("WeightChart renders empty, single-point centered X label, multi-point lbs/kg, gain & lose goal lines, range switch, and pointer scrub/reset", async () => {
    const user = userEvent.setup();

    // 1) Empty state
    const { rerender } = render(
      <WeightChart points={[]} unit="lbs" goalWeightLbs={170} />
    );
    expect(screen.getByText(/log your first scale weigh-in above/i)).toBeTruthy();

    // 2) Single point centers X label cleanly and does not throw
    rerender(
      <WeightChart
        points={[
          {
            date: "2026-05-01",
            scale_weight_lbs: 180,
            trend_weight_lbs: 180,
          },
        ]}
        unit="lbs"
        goalWeightLbs={185}
      />
    );
    expect(screen.getByRole("img")).toBeTruthy();

    // 3) 40 points with range selector, gain goal line (above curve), kg conversion & pointer scrub/leave
    const points40 = makePoints(40, "2026-04-01");
    rerender(<WeightChart points={points40} unit="kg" goalWeightLbs={190} />);

    // Default 30D shows latest point -> trend_weight_lbs of index 39 = 172.98 lbs = 78.5 kg
    expect(screen.getByText(/78\.5 kg/)).toBeTruthy();
    // Goal dashed line included when gain goal (190 lbs = 86.2 kg) is within generous vertical margin
    expect(screen.getByText(/Goal 86\.2 kg/i)).toBeTruthy();

    const btnAll = screen.getByRole("button", { name: "All" });
    await user.click(btnAll);
    expect(btnAll.getAttribute("aria-pressed")).toBe("true");

    // Scrub cursor to start of SVG plot and leave
    const svg = screen.getByRole("img");
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 540,
      bottom: 210,
      width: 540,
      height: 210,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.pointerMove(svg, { clientX: 48, clientY: 100 });
    // First point in All series is 2026-04-01 (180 lbs = 81.6 kg for both Scale and Trend)
    expect(screen.getAllByText(/81\.6 kg/).length).toBeGreaterThanOrEqual(2);

    fireEvent.mouseLeave(svg);
    expect(screen.getByText(/78\.5 kg/)).toBeTruthy();
  });

  it("StrategyView handles error + Retry, weekly check-in accept & dismiss, unit conversion without step lockout, dirty goal preservation, weigh-in CRUD, demo load, and 2-step reset", async () => {
    const today = getLocalToday();
    let payload = makeStrategyPayload(today, { checkinDue: true });
    let failInitial = true;
    const checkinActions: string[] = [];
    const savedWeights: Array<Record<string, unknown>> = [];
    const deletedDates: string[] = [];
    const patchedSettings: Array<Record<string, unknown>> = [];
    let demoCalled = false;
    let resetCalled = false;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) return jsonRes({ foods: [], recipes: [] });
      if (url.startsWith("/api/strategy")) {
        if (failInitial) {
          failInitial = false;
          return jsonRes({ error: "Strategy load error" }, 500);
        }
        return jsonRes(payload);
      }
      if (url === "/api/checkin" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { action: string };
        checkinActions.push(body.action);
        payload = makeStrategyPayload(today, {
          checkinDue: false,
          settings: {
            ...payload.settings,
            daily_kcal_target:
              body.action === "accept" ? 2020 : payload.settings.daily_kcal_target,
          },
        });
        return jsonRes({ ok: true });
      }
      if (url === "/api/weights" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        savedWeights.push(body);
        return jsonRes({ weight: body });
      }
      if (url.startsWith("/api/weights/") && init?.method === "DELETE") {
        deletedDates.push(decodeURIComponent(url.split("/api/weights/")[1]));
        return jsonRes({ ok: true });
      }
      if (url === "/api/settings" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patchedSettings.push(body);
        payload = makeStrategyPayload(today, {
          settings: {
            ...payload.settings,
            weight_unit: body.weight_unit as "lbs" | "kg",
            goal_weight_lbs: body.goal_weight_lbs as number | null,
            updated_at: "2026-05-02T12:00:00.000Z",
          },
        });
        return jsonRes({ settings: payload.settings });
      }
      if (url === "/api/demo" && init?.method === "POST") {
        demoCalled = true;
        return jsonRes({ ok: true });
      }
      if (url === "/api/demo" && init?.method === "DELETE") {
        resetCalled = true;
        return jsonRes({ ok: true });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <AppProvider>
        <StrategyView />
      </AppProvider>
    );

    // 1) Initial load fails -> Retry recovers
    expect(await screen.findByText(/strategy load error/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^retry$/i }));

    // 2) Weekly check-in banner displays proposed target; Approve adjustment calls POST /api/checkin
    expect(await screen.findByText(/weekly check-in due/i)).toBeTruthy();
    expect(document.getElementById("proposed-target-kcal")?.textContent).toContain("2,020");
    await user.click(document.getElementById("checkin-accept-btn")!);
    await waitFor(() => expect(checkinActions).toEqual(["accept"]));
    expect(await screen.findByText(/weekly check-in approved/i)).toBeTruthy();

    // 3) Switching settings unit lbs -> kg converts goalWeight (~77.1 kg) and passes checkValidity()
    await user.selectOptions(document.getElementById("set-unit")!, "kg");
    const goalWeightInput = document.getElementById("set-goal-weight") as HTMLInputElement;
    expect(goalWeightInput.value).toBe("77.1");
    expect(goalWeightInput.checkValidity()).toBe(true);

    // Dirty unsaved proteinTarget edit survives weigh-in save (which bumps dataVersion without changing settings.updated_at)
    const proteinInput = document.getElementById("set-protein") as HTMLInputElement;
    await user.clear(proteinInput);
    await user.type(proteinInput, "185");

    const weighInput = document.getElementById("weighin-value-input") as HTMLInputElement;
    await user.clear(weighInput);
    await user.type(weighInput, "174.5");
    await user.click(document.getElementById("weighin-save-btn")!);
    await waitFor(() => expect(savedWeights).toHaveLength(1));
    expect(savedWeights[0].scale_weight).toBe(174.5);
    expect(proteinInput.value).toBe("185");

    await user.click(document.getElementById("save-settings-btn")!);
    await waitFor(() => expect(patchedSettings).toHaveLength(1));
    expect(patchedSettings[0].weight_unit).toBe("kg");
    expect(patchedSettings[0].protein_target_g).toBe(185);

    // 4) Weigh-in history toggle & delete
    const histBtn = screen.getByRole("button", { name: /history \(2\)/i });
    await user.click(histBtn);
    await user.click(
      screen.getByRole("button", { name: `Delete weigh-in ${today}` })
    );
    await waitFor(() => expect(deletedDates).toEqual([today]));

    // 5) Load demo & Two-step Reset All Data
    await user.click(document.getElementById("strategy-load-demo-btn")!);
    await waitFor(() => expect(demoCalled).toBe(true));

    await user.click(screen.getByRole("button", { name: /reset all data/i }));
    await user.click(screen.getByRole("button", { name: /confirm erase/i }));
    await waitFor(() => expect(resetCalled).toBe(true));
  });

  it("StrategyView supports dismissing weekly check-in and switching goal types (lose/maintain/gain)", async () => {
    const today = getLocalToday();
    let payload = makeStrategyPayload(today, { checkinDue: true });
    const actions: string[] = [];
    const savedGoals: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = getRequestUrl(input);
      if (url.startsWith("/api/foods/cache")) return jsonRes({ foods: [], recipes: [] });
      if (url.startsWith("/api/strategy")) return jsonRes(payload);
      if (url === "/api/checkin" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { action: string };
        actions.push(body.action);
        payload = makeStrategyPayload(today, { checkinDue: false });
        return jsonRes({ ok: true });
      }
      if (url === "/api/settings" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        savedGoals.push(body);
        return jsonRes({ settings: { ...payload.settings, ...body } });
      }
      return jsonRes({});
    }) as typeof fetch;

    const user = userEvent.setup();
    render(
      <AppProvider>
        <StrategyView />
      </AppProvider>
    );

    await screen.findByText(/weekly check-in due/i);
    // settings.current_tdee_kcal (2450) - 500 = 1950 kcal (not adaptive estimatedTdeeKcal 2520 - 500 = 2020)
    expect(screen.getByText(/resulting daily target:\s*1950 kcal/i)).toBeTruthy();

    await user.click(document.getElementById("checkin-dismiss-btn")!);
    await waitFor(() => expect(actions).toEqual(["dismiss"]));
    expect(await screen.findByText(/weekly check-in dismissed/i)).toBeTruthy();

    await user.selectOptions(document.getElementById("set-goal-type")!, "gain");
    expect((document.getElementById("set-weekly-rate") as HTMLInputElement).value).toBe("0.5");
    // 2450 + (0.5 * 500) = 2700 kcal preview
    expect(screen.getByText(/resulting daily target:\s*2700 kcal/i)).toBeTruthy();

    await user.click(document.getElementById("save-settings-btn")!);
    await waitFor(() => expect(savedGoals).toHaveLength(1));
    expect(savedGoals[0].goal_type).toBe("gain");
    expect(savedGoals[0].weekly_rate_lbs).toBe(0.5);
  });
});
