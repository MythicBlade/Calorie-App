"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Lock,
  Moon,
  Plus,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  Utensils,
} from "lucide-react";
import { syncLocalCacheFromServer } from "@/lib/local-cache";
import { useAppContext } from "./AppContext";
import { useTheme } from "./ThemeProvider";
import { FastAddModal } from "./add-food/FastAddModal";
import { OnboardingModal } from "./OnboardingModal";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const {
    openAddModal,
    setIsOnboardingOpen,
    passcodeLocked,
    setPasscodeLocked,
    notifyDataChanged,
  } = useAppContext();

  const [passcodeInput, setPasscodeInput] = useState("");
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // ignore SW registration failure in restricted contexts
      });
    }
  }, []);

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeError(null);
    const code = passcodeInput.trim();
    if (!code) return;

    setUnlocking(true);
    try {
      const res = await fetch("/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: code }),
      });

      const body = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 429) {
        setPasscodeError(
          (body as { error?: string }).error || "Incorrect passcode."
        );
        return;
      }
      if (!res.ok) {
        setPasscodeError(
          (body as { error?: string }).error || "Could not verify passcode."
        );
        return;
      }

      setPasscodeLocked(false);
      setPasscodeInput("");
      syncLocalCacheFromServer().catch(() => {});
      notifyDataChanged();
    } catch {
      setPasscodeError("Network error while verifying passcode.");
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-inner">
          <Link href="/" className="brand-mark">
            <span className="brand-icon" aria-hidden="true">
              <Activity size={17} />
            </span>
            <span className="brand-name">MacroPulse</span>
          </Link>

          <div className="top-actions">
            <button
              id="open-setup-btn"
              type="button"
              className="icon-btn"
              onClick={() => setIsOnboardingOpen(true)}
              aria-label="Open baseline setup or demo loader"
              title="Baseline Setup & Demo"
            >
              <SlidersHorizontal size={17} />
            </button>
            <button
              id="theme-toggle-btn"
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            >
              {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">{children}</main>

      <nav className="bottom-nav" aria-label="Primary navigation">
        <div className="bottom-nav-inner">
          <Link
            id="nav-today"
            href="/"
            aria-current={pathname === "/" ? "page" : undefined}
            className={`nav-link ${pathname === "/" ? "active" : ""}`}
          >
            <Utensils size={19} />
            <span>Today</span>
          </Link>

          <button
            id="fab-add-food"
            type="button"
            className="fab-add"
            onClick={() => openAddModal()}
            aria-label="Add Food"
          >
            <Plus size={25} strokeWidth={2.5} />
          </button>

          <Link
            id="nav-strategy"
            href="/strategy"
            aria-current={pathname === "/strategy" ? "page" : undefined}
            className={`nav-link ${pathname === "/strategy" ? "active" : ""}`}
          >
            <TrendingUp size={19} />
            <span>Strategy</span>
          </Link>
        </div>
      </nav>

      <FastAddModal />
      <OnboardingModal />

      {passcodeLocked && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="passcode-title"
        >
          <div className="modal-sheet" style={{ maxWidth: 400 }}>
            <div className="modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Lock size={18} style={{ color: "var(--primary)" }} />
                <h2 id="passcode-title" className="modal-title">
                  Passcode Required
                </h2>
              </div>
            </div>
            <form onSubmit={handlePasscodeSubmit} className="modal-body">
              <p className="muted-text" style={{ margin: 0 }}>
                Enter the configured self-hosting passcode to unlock MacroPulse.
              </p>
              <label className="sr-only" htmlFor="passcode-unlock-input">
                Passcode
              </label>
              <input
                id="passcode-unlock-input"
                className="input mono"
                type="password"
                autoFocus
                placeholder="Enter APP_PASSCODE"
                aria-label="Passcode"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
              />
              {passcodeError && (
                <div className="alert-box alert-danger" role="alert">
                  {passcodeError}
                </div>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                disabled={unlocking || !passcodeInput.trim()}
              >
                {unlocking ? "Verifying..." : "Unlock"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
