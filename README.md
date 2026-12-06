# MacroPulse — Adaptive Calorie & Expenditure Tracker

A mobile-first, local-first Progressive Web App built with **Next.js (App Router)**, **TypeScript**, **Vanilla CSS**, **SQLite / libSQL (Turso-ready)**, **IndexedDB**, and server-side proxies for **USDA FoodData Central**, **Open Food Facts**, and **Google Gemini**.

## Features

- **Zero-Roundtrip Local Cache:** Frequent foods, saved recipes, and scanned barcodes are mirrored in client-side IndexedDB (`idb`) for instant `<5ms` search and lookup.
- **4-Mode Fast Add Modal:** Opens directly to your last-used tab:
  - **Barcode:** Live camera UPC/EAN scanning (`html5-qrcode`) + manual entry, IndexedDB-first lookup, Open Food Facts fallback with auto-caching, and Gemini Nutrition Label OCR fallback on unknown barcodes.
  - **Search & Recipes:** `All | Frequent | Recipes` filters + USDA FoodData Central (`Foundation` & `SR Legacy`) search with Atwater (`2048`/`2047`) calorie fallbacks, plus a batch **Recipe Builder** (AI text parsing, cached food search, multi-barcode entry, and final cooked gram yield).
  - **AI Food Recognition:** Freeform meal descriptions and/or compressed meal/kitchen-scale photos sent to Gemini Structured Outputs, honoring negatives (`"no butter"`), fractions (`"1/8 of the pot"`), and scale displays with an editable confirmation screen.
  - **Quick Add:** Minimal 4-field calorie & macro form (`kcal` required; `protein`, `carbs`, `fat` optional).
- **Adaptive Expenditure Engine (MacroFactor-style loop):**
  - **EMA Trend Weight:** $\alpha = 0.1$ exponential moving average carrying forward missed weigh-ins cleanly.
  - **14-Day Rolling TDEE:** Computes raw expenditure from rolling intake and trend-weight delta ($3500\text{ kcal/lb}$) with nightly 80/20 smoothing.
  - **Guardrails & Weekly Check-In:** 7-day compliance gate ($\ge 5$ food days, $\ge 3$ weigh-ins), explicit **Fasting Day** toggle (distinguished from forgotten 0-kcal logs), $\pm 100\text{ kcal/wk}$ check-in adjustment cap, protein target floor, and one-tap check-in approval.
- **Responsive UI:** Light (`Warm Alabaster`) & Dark (`Obsidian Slate`) themes, interactive SVG dual-line Scale vs. EMA Trend chart, and PWA installability (`manifest.webmanifest` + service worker).

---

## Setup & Configuration

1. Install dependencies:
   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and configure keys as needed:
   ```bash
   cp .env.example .env.local
   ```

   | Variable | Required | Description |
   | --- | --- | --- |
   | `DATABASE_URL` | No | Defaults to `file:./data/calorie-app.db`. Set a `libsql://...` URL for Turso. |
   | `DATABASE_AUTH_TOKEN` | Only for Turso | Auth token for remote Turso libSQL databases. |
   | `GEMINI_API_KEY` | For AI tabs | Server-side key for meal parsing, label OCR, and recipe text parsing. |
   | `GEMINI_MODEL` | No | Defaults to `gemini-2.5-flash`. |
   | `USDA_API_KEY` | Recommended | Free `api.data.gov` key (1,000 req/hr). Falls back to rate-limited `DEMO_KEY`. |
   | `APP_PASSCODE` | No | Optional passcode gate when self-hosting. |

3. Start the development server:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser. On first visit, complete onboarding or click **Load 21-Day Demo Data** to explore the full adaptive expenditure loop and Weekly Check-In flow.

---

## Scripts

```bash
npm run dev     # Start Next.js dev server
npm test        # Run Vitest unit & API integration tests
npm run lint    # Run ESLint
npm run build   # Create production build
npm start       # Run production server
```

---

## Architecture & Database

- **Single-User Default, Multi-User Ready:** Every table (`foods`, `recipes`, `food_logs`, `weight_logs`, `day_meta`, `user_settings`, `checkin_history`) is foreign-keyed to `users(id)` and scoped via `getCurrentUserId()` in `src/lib/auth.ts`, allowing session/JWT auth to be added later without schema rewrites.
- **Schema:** Managed idempotently in `src/lib/schema.ts` and `src/lib/db.ts` via `@libsql/client`.
- **Tests:** Located in `tests/adaptive-engine.test.ts`, `tests/nutrition-parsers.test.ts`, and `tests/api-workflow.test.ts` (running against in-memory libSQL).