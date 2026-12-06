"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Loader2,
  ScanBarcode,
  Sparkles,
  StopCircle,
} from "lucide-react";
import { apiFetch, UnauthorizedError } from "@/lib/api-client";
import { getLocalToday } from "@/lib/date";
import {
  bumpLocalFoodUsage,
  compressImageToBase64,
  getLocalFoodByBarcode,
  putLocalFood,
} from "@/lib/local-cache";
import { normalizeBarcode, scalePer100g } from "@/lib/nutrition";
import type { FoodRecord } from "@/lib/types";
import { useAppContext } from "../AppContext";
import { PortionLogger } from "./PortionLogger";

interface BarcodeTabProps {
  onDone: () => void;
}

export function BarcodeTab({ onDone }: BarcodeTabProps) {
  const { activeDate, notifyDataChanged, setPasscodeLocked } = useAppContext();
  const [barcodeInput, setBarcodeInput] = useState("");
  const [scannerActive, setScannerActive] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [foundFood, setFoundFood] = useState<{
    food: FoodRecord;
    sourceLabel: string;
  } | null>(null);
  const [portionGrams, setPortionGrams] = useState("100");
  const [logging, setLogging] = useState(false);

  // Miss fallback (Nutrition Label OCR or Manual entry)
  const [missedBarcode, setMissedBarcode] = useState<string | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customBrand, setCustomBrand] = useState("");
  const [customServingG, setCustomServingG] = useState("100");
  const [customKcal100, setCustomKcal100] = useState("");
  const [customP100, setCustomP100] = useState("0");
  const [customC100, setCustomC100] = useState("0");
  const [customF100, setCustomF100] = useState("0");
  const [savingCustom, setSavingCustom] = useState(false);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scannerRef = useRef<any>(null);
  const mountedRef = useRef(true);
  const cameraSessionIdRef = useRef(0);
  const scanHandledRef = useRef(false);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const teardownScannerInstance = useCallback(async (inst: any) => {
    if (!inst) return;
    try {
      await inst.stop();
    } catch {
      // ignore if not actively scanning
    }
    try {
      inst.clear();
    } catch {
      // ignore
    }
  }, []);

  const stopCamera = useCallback(async () => {
    cameraSessionIdRef.current += 1;
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (mountedRef.current) {
      setScannerActive(false);
    }
    await teardownScannerInstance(inst);
  }, [teardownScannerInstance]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cameraSessionIdRef.current += 1;
      const inst = scannerRef.current;
      scannerRef.current = null;
      void teardownScannerInstance(inst);
    };
  }, [teardownScannerInstance]);

  const performLookup = useCallback(
    async (rawCode: string) => {
      const code = normalizeBarcode(rawCode);
      if (code.length < 4 || code.length > 64) {
        setError("Enter a valid UPC/EAN barcode (4 to 64 digits).");
        return;
      }

      setError(null);
      setMissedBarcode(null);
      setFoundFood(null);
      setLoading(true);

      try {
        const localHit = await getLocalFoodByBarcode(code).catch(() => null);
        if (!mountedRef.current) return;
        if (localHit) {
          setFoundFood({ food: localHit, sourceLabel: "Instant local cache" });
          setPortionGrams(String(localHit.serving_grams || 100));
          return;
        }

        const res = await fetch(`/api/barcode/${encodeURIComponent(code)}`);
        if (!mountedRef.current) return;
        if (res.status === 401) {
          setPasscodeLocked(true);
          return;
        }

        const data = await res.json().catch(() => ({}));
        if (res.status === 404) {
          setMissedBarcode(code);
          setCustomName("");
          setCustomBrand("");
          setCustomServingG("100");
          setCustomKcal100("");
          setCustomP100("0");
          setCustomC100("0");
          setCustomF100("0");
          return;
        }
        if (!res.ok || !data.food) {
          throw new Error(data.error || "Barcode lookup failed.");
        }

        const food = data.food as FoodRecord;
        await putLocalFood(food).catch(() => {});
        if (!mountedRef.current) return;
        setFoundFood({
          food,
          sourceLabel: data.cached
            ? "Local database"
            : "Open Food Facts (cached)",
        });
        setPortionGrams(String(food.serving_grams || 100));
      } catch (err) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : "Lookup failed.");
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [setPasscodeLocked]
  );

  // Start Html5Qrcode inside an effect after #barcode-reader-box commits to the DOM
  useEffect(() => {
    if (!scannerActive) return;

    const sessionId = ++cameraSessionIdRef.current;
    scanHandledRef.current = false;

    async function initCamera() {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (!mountedRef.current || cameraSessionIdRef.current !== sessionId) {
          return;
        }
        const scanner = new Html5Qrcode("barcode-reader-box");
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 140 } },
          (decodedText: string) => {
            if (scanHandledRef.current || cameraSessionIdRef.current !== sessionId) {
              return;
            }
            scanHandledRef.current = true;
            setBarcodeInput(decodedText);
            void stopCamera();
            void performLookup(decodedText);
          },
          () => {
            // ignore per-frame misses
          }
        );

        // If user closed modal/stopped camera while scanner.start() was awaiting permission/init
        if (!mountedRef.current || cameraSessionIdRef.current !== sessionId) {
          scannerRef.current = null;
          await teardownScannerInstance(scanner);
        }
      } catch (err) {
        if (!mountedRef.current || cameraSessionIdRef.current !== sessionId) {
          return;
        }
        await stopCamera();
        if (mountedRef.current) {
          setScannerError(
            err instanceof Error
              ? `Camera unavailable (${err.message}). Enter the barcode manually below.`
              : "Camera unavailable on this device. Enter the barcode manually below."
          );
        }
      }
    }

    void initCamera();
  }, [scannerActive, performLookup, stopCamera, teardownScannerInstance]);

  const startCamera = () => {
    setScannerError(null);
    setError(null);
    setScannerActive(true);
  };

  const handleLabelOcr = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setOcrLoading(true);
    setError(null);
    try {
      const { base64, mimeType } = await compressImageToBase64(file);
      const data = await apiFetch<{
        name?: string;
        brand?: string | null;
        serving_grams?: number;
        kcal_per_100g?: number;
        protein_per_100g?: number;
        carbs_per_100g?: number;
        fat_per_100g?: number;
      }>(
        "/api/ai/parse-label",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64: base64,
            mimeType,
            productHint: missedBarcode ? `Barcode ${missedBarcode}` : undefined,
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not parse nutrition label.",
        }
      );

      setCustomName(data.name || "");
      setCustomBrand(data.brand || "");
      setCustomServingG(String(data.serving_grams || 100));
      setCustomKcal100(String(Math.round(data.kcal_per_100g || 0)));
      setCustomP100(String(data.protein_per_100g || 0));
      setCustomC100(String(data.carbs_per_100g || 0));
      setCustomF100(String(data.fat_per_100g || 0));
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Label OCR failed.");
      }
    } finally {
      setOcrLoading(false);
    }
  };

  const handleSaveCustomBarcodeFood = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customKcal100.trim()) {
      setError("Enter product name and kcal per 100g.");
      return;
    }

    setSavingCustom(true);
    setError(null);
    try {
      const servingG = Math.max(0.1, Number(customServingG) || 100);
      const data = await apiFetch<{ food: FoodRecord }>(
        "/api/foods",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: customName.trim(),
            brand: customBrand.trim() || null,
            barcode: missedBarcode,
            source: "custom",
            serving_grams: servingG,
            serving_label: `${servingG}g serving`,
            kcal_per_100g: Math.max(0, Number(customKcal100) || 0),
            protein_per_100g: Math.max(0, Number(customP100) || 0),
            carbs_per_100g: Math.max(0, Number(customC100) || 0),
            fat_per_100g: Math.max(0, Number(customF100) || 0),
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Could not save custom food.",
        }
      );

      await putLocalFood(data.food).catch(() => {});
      setMissedBarcode(null);
      setFoundFood({ food: data.food, sourceLabel: "Saved custom food" });
      setPortionGrams(String(data.food.serving_grams || 100));
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Could not save food.");
      }
    } finally {
      setSavingCustom(false);
    }
  };

  const handleLogFoundFood = async () => {
    if (!foundFood) return;
    const f = foundFood.food;
    const grams = Math.max(0.1, Number(portionGrams) || f.serving_grams || 100);
    const scaled = scalePer100g(f, grams);

    setLogging(true);
    setError(null);
    try {
      const targetDate = activeDate || getLocalToday();
      await apiFetch(
        "/api/logs",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: targetDate,
            items: [
              {
                food_id: f.id,
                label: f.brand ? `${f.name} (${f.brand})` : f.name,
                grams,
                ...scaled,
                source: f.source,
              },
            ],
          }),
        },
        {
          onUnauthorized: () => setPasscodeLocked(true),
          fallbackError: "Failed to log product.",
        }
      );

      await bumpLocalFoodUsage(f.id).catch(() => {});
      notifyDataChanged();
      onDone();
    } catch (err) {
      if (!(err instanceof UnauthorizedError)) {
        setError(err instanceof Error ? err.message : "Failed to log product.");
      }
    } finally {
      setLogging(false);
    }
  };

  return (
    <div className="field" style={{ gap: 12 }}>
      <div className="row-between">
        <span className="muted-text">Scan UPC / EAN or enter digits</span>
        {scannerActive ? (
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={() => void stopCamera()}
          >
            <StopCircle size={15} /> Stop Camera
          </button>
        ) : (
          <button
            id="start-camera-btn"
            type="button"
            className="btn btn-sm"
            onClick={startCamera}
          >
            <Camera size={15} /> Start Camera
          </button>
        )}
      </div>

      {scannerActive && (
        <div id="barcode-reader-box" className="scanner-box" />
      )}

      {scannerError && (
        <div className="alert-box alert-warning" role="status">
          {scannerError}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void performLookup(barcodeInput);
        }}
        className="row-between"
        style={{ gap: 8 }}
      >
        <input
          id="barcode-manual-input"
          className="input mono"
          type="text"
          inputMode="numeric"
          placeholder="Enter barcode (e.g. 748927028638)"
          aria-label="Barcode number"
          value={barcodeInput}
          onChange={(e) => setBarcodeInput(e.target.value)}
        />
        <button
          id="barcode-lookup-btn"
          type="submit"
          className="btn btn-primary"
          disabled={loading}
        >
          {loading ? (
            <Loader2 size={17} className="spinner" />
          ) : (
            <ScanBarcode size={17} />
          )}
          <span>Lookup</span>
        </button>
      </form>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          {error}
        </div>
      )}

      {foundFood && (
        <div className="card card-compact field" style={{ gap: 12 }}>
          <div className="row-between">
            <div>
              <div style={{ fontWeight: 700, fontSize: "1rem" }}>
                {foundFood.food.name}
              </div>
              <div className="subtle-text">
                {foundFood.food.brand ? `${foundFood.food.brand} · ` : ""}
                {foundFood.sourceLabel}
              </div>
            </div>
            <span className="pill pill-primary">Matched</span>
          </div>

          <PortionLogger
            food={foundFood.food}
            portionGrams={portionGrams}
            onPortionChange={setPortionGrams}
            onLog={() => void handleLogFoundFood()}
            logging={logging}
            inputId="barcode-grams"
            logButtonId="barcode-log-btn"
          />
        </div>
      )}

      {missedBarcode && (
        <form
          onSubmit={handleSaveCustomBarcodeFood}
          className="card card-compact field"
          style={{ gap: 12 }}
        >
          <div>
            <div className="section-title">
              Barcode {missedBarcode} not found
            </div>
            <div className="subtle-text">
              Snap the nutrition label for AI extraction, or enter values per
              100g.
            </div>
          </div>

          <label htmlFor="label-ocr-input" className="btn file-upload-btn">
            {ocrLoading ? (
              <>
                <Loader2 size={16} className="spinner" /> Reading Nutrition
                Label...
              </>
            ) : (
              <>
                <Sparkles size={16} /> Snap Nutrition Label (AI)
              </>
            )}
            <input
              id="label-ocr-input"
              className="sr-only"
              type="file"
              accept="image/*"
              onChange={handleLabelOcr}
            />
          </label>

          <div className="grid-2">
            <div className="field">
              <label className="field-label" htmlFor="custom-bc-name">
                Product Name *
              </label>
              <input
                id="custom-bc-name"
                className="input"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-bc-brand">
                Brand
              </label>
              <input
                id="custom-bc-brand"
                className="input"
                value={customBrand}
                onChange={(e) => setCustomBrand(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label className="field-label" htmlFor="custom-bc-serving">
                Serving (g)
              </label>
              <input
                id="custom-bc-serving"
                className="input mono"
                type="number"
                min="0.1"
                step="any"
                value={customServingG}
                onChange={(e) => setCustomServingG(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-bc-kcal">
                kcal per 100g *
              </label>
              <input
                id="custom-bc-kcal"
                className="input mono"
                type="number"
                min="0"
                step="any"
                value={customKcal100}
                onChange={(e) => setCustomKcal100(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="grid-3">
            <div className="field">
              <label className="field-label" htmlFor="custom-bc-p">
                P / 100g
              </label>
              <input
                id="custom-bc-p"
                className="input mono"
                type="number"
                min="0"
                step="any"
                value={customP100}
                onChange={(e) => setCustomP100(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-bc-c">
                C / 100g
              </label>
              <input
                id="custom-bc-c"
                className="input mono"
                type="number"
                min="0"
                step="any"
                value={customC100}
                onChange={(e) => setCustomC100(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-bc-f">
                F / 100g
              </label>
              <input
                id="custom-bc-f"
                className="input mono"
                type="number"
                min="0"
                step="any"
                value={customF100}
                onChange={(e) => setCustomF100(e.target.value)}
              />
            </div>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={savingCustom}
          >
            {savingCustom ? "Saving..." : "Save Custom Food"}
          </button>
        </form>
      )}
    </div>
  );
}
