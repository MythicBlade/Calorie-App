import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetUnlockRateLimitForTests,
} from "@/lib/auth";
import { handleApiError, readJsonBody } from "@/lib/api-utils";
import { resetDbForTests } from "@/lib/db";
import { GET as getHealth } from "@/app/api/health/route";
import {
  DELETE as deleteUnlock,
  POST as postUnlock,
} from "@/app/api/auth/unlock/route";
import { POST as postAnalyzeFood } from "@/app/api/ai/analyze-food/route";
import { POST as postParseLabel } from "@/app/api/ai/parse-label/route";
import { POST as postParseRecipe } from "@/app/api/ai/parse-recipe/route";

const { generateContentMock } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
}));

vi.mock("@google/genai", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@google/genai")>();
  return {
    ...mod,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: generateContentMock,
      };
    },
  };
});

describe("auth, passcode security, body bounds & AI error mapping", () => {
  beforeEach(async () => {
    await resetDbForTests(":memory:");
    resetUnlockRateLimitForTests();
    generateContentMock.mockReset();
    delete process.env.APP_PASSCODE;
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    delete process.env.APP_PASSCODE;
    delete process.env.GEMINI_API_KEY;
  });

  it("enforces APP_PASSCODE with HttpOnly HMAC cookies, malformed cookie safety, and rate limiting", async () => {
    process.env.APP_PASSCODE = "super-secret-pass";

    // Unauthenticated health check fails with 401
    const unauthRes = await getHealth(new Request("http://localhost/api/health"));
    expect(unauthRes.status).toBe(401);

    // Malformed percent-encoded cookie must return 401, not 500 URIError
    const malformedRes = await getHealth(
      new Request("http://localhost/api/health", {
        headers: { cookie: "calorie_session=%E0%A4%A" },
      })
    );
    expect(malformedRes.status).toBe(401);

    // Raw plaintext passcode in cookie must NOT be accepted (only HMAC session token or x-app-passcode header)
    const rawCookieRes = await getHealth(
      new Request("http://localhost/api/health", {
        headers: { cookie: "calorie_session=super-secret-pass" },
      })
    );
    expect(rawCookieRes.status).toBe(401);

    // Wrong unlock attempt returns 401 and clears cookie
    const badUnlock = await postUnlock(
      new Request("http://localhost/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.5" },
        body: JSON.stringify({ passcode: "wrong" }),
      })
    );
    expect(badUnlock.status).toBe(401);
    expect(badUnlock.headers.get("set-cookie")).toContain("Max-Age=0");

    // Correct unlock returns 200 and sets HttpOnly SameSite=Lax cookie
    const goodUnlock = await postUnlock(
      new Request("https://tracker.example.com/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.5" },
        body: JSON.stringify({ passcode: "super-secret-pass" }),
      })
    );
    expect(goodUnlock.status).toBe(200);
    const setCookie = goodUnlock.headers.get("set-cookie") || "";
    expect(setCookie).toContain("calorie_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");
    expect(setCookie).not.toContain("super-secret-pass");

    // Extract cookie pair and verify authenticated access
    const cookiePair = setCookie.split(";")[0];
    const authRes = await getHealth(
      new Request("http://localhost/api/health", {
        headers: { cookie: cookiePair },
      })
    );
    expect(authRes.status).toBe(200);

    // DELETE unlock clears cookie
    const logoutRes = await deleteUnlock(
      new Request("http://localhost/api/auth/unlock", { method: "DELETE" })
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

    // 10 consecutive bad attempts trigger 429 rate limit
    for (let i = 0; i < 10; i++) {
      const r = await postUnlock(
        new Request("http://localhost/api/auth/unlock", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.99" },
          body: JSON.stringify({ passcode: "nope" }),
        })
      );
      expect(r.status).toBe(401);
    }
    const throttled = await postUnlock(
      new Request("http://localhost/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.99" },
        body: JSON.stringify({ passcode: "super-secret-pass" }),
      })
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("Retry-After")).toBeTruthy();
  });

  it("enforces bounded JSON reads (413) and maps malformed JSON (400) and generic 500s safely", async () => {
    await expect(
      readJsonBody(
        new Request("http://localhost/test", {
          method: "POST",
          body: "{bad json",
        })
      )
    ).rejects.toMatchObject({ name: "BadRequestError" });

    // Oversized stream without Content-Length still triggers 413
    const bigPayload = JSON.stringify({ text: "x".repeat(2000) });
    await expect(
      readJsonBody(
        new Request("http://localhost/test", {
          method: "POST",
          body: bigPayload,
        }),
        512
      )
    ).rejects.toMatchObject({ name: "PayloadTooLargeError" });

    // Raw internal error messages are sanitized on 500
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res500 = handleApiError(new Error("SQLITE_CANTOPEN: /secret/path.db"));
    expect(res500.status).toBe(500);
    const body500 = await res500.json();
    expect(body500.error).toBe("Internal server error");
    expect(JSON.stringify(body500)).not.toContain("/secret/path.db");
    errSpy.mockRestore();
  });

  it("validates AI payloads, handles missing GEMINI_API_KEY (503), and maps invalid Gemini outputs to 502", async () => {
    // Missing key returns 503 GEMINI_UNCONFIGURED
    const unconfigured = await postAnalyzeFood(
      new Request("http://localhost/api/ai/analyze-food", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "2 eggs" }),
      })
    );
    expect(unconfigured.status).toBe(503);
    expect((await unconfigured.json()).code).toBe("GEMINI_UNCONFIGURED");

    process.env.GEMINI_API_KEY = "test-gemini-key";

    // Unsupported mimeType returns 400
    const badMime = await postAnalyzeFood(
      new Request("http://localhost/api/ai/analyze-food", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: "AAAA".repeat(20),
          mimeType: "application/pdf",
        }),
      })
    );
    expect(badMime.status).toBe(400);

    // Empty base64 after prefix strip returns 400
    const emptyB64 = await postParseLabel(
      new Request("http://localhost/api/ai/parse-label", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: "data:image/jpeg;base64,",
          mimeType: "image/jpeg",
        }),
      })
    );
    expect(emptyB64.status).toBe(400);

    // Gemini returning malformed/out-of-bounds schema returns 502 (not 400 client error)
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        name: "Invalid Label",
        brand: null,
        serving_grams: 50,
        serving_label: "50g",
        kcal_per_100g: 999999, // exceeds 2000 max
        protein_per_100g: 10,
        carbs_per_100g: 10,
        fat_per_100g: 10,
        confidence: "high",
      }),
    });
    const invalidModelOut = await postParseLabel(
      new Request("http://localhost/api/ai/parse-label", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: "AAAA".repeat(20),
          mimeType: "image/jpeg",
        }),
      })
    );
    expect(invalidModelOut.status).toBe(502);

    // Valid Gemini responses succeed and fence user input
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        items: [
          {
            name: "Scrambled Eggs (no butter)",
            estimated_grams: 100,
            kcal: 148,
            protein_g: 12,
            carbs_g: 1.2,
            fat_g: 10,
            confidence: "high",
          },
        ],
      }),
    });
    const okAnalyze = await postAnalyzeFood(
      new Request("http://localhost/api/ai/analyze-food", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "2 scrambled eggs, no butter" }),
      })
    );
    expect(okAnalyze.status).toBe(200);
    expect((await okAnalyze.json()).items[0].name).toContain("Eggs");

    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        suggested_name: "Turkey Chili",
        estimated_cooked_grams: 1200,
        ingredients: [
          {
            name: "Ground Turkey",
            grams: 500,
            kcal: 750,
            protein_g: 100,
            carbs_g: 0,
            fat_g: 38,
          },
        ],
      }),
    });
    const okRecipe = await postParseRecipe(
      new Request("http://localhost/api/ai/parse-recipe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "1 lb ground turkey" }),
      })
    );
    expect(okRecipe.status).toBe(200);
    expect((await okRecipe.json()).suggested_name).toBe("Turkey Chili");
  });
});
