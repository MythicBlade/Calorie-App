"use client";

import React, { useEffect } from "react";
import { ScanBarcode, Search, Sparkles, X, Zap } from "lucide-react";
import { useAppContext, type AddFoodTab } from "../AppContext";
import { AiFoodTab } from "./AiFoodTab";
import { BarcodeTab } from "./BarcodeTab";
import { QuickAddTab } from "./QuickAddTab";
import { SearchTab } from "./SearchTab";

const TABS: Array<{
  id: AddFoodTab;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { id: "barcode", label: "Barcode", icon: ScanBarcode },
  { id: "search", label: "Search", icon: Search },
  { id: "ai", label: "AI", icon: Sparkles },
  { id: "quick", label: "Quick", icon: Zap },
];

export function FastAddModal() {
  const {
    isAddModalOpen,
    closeAddModal,
    activeAddTab,
    setActiveAddTab,
    activeDate,
    passcodeLocked,
  } = useAppContext();

  useEffect(() => {
    if (!isAddModalOpen || passcodeLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAddModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAddModalOpen, passcodeLocked, closeAddModal]);

  if (!isAddModalOpen) return null;

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = e.key === "ArrowRight" ? 1 : -1;
    const nextIdx = (idx + delta + TABS.length) % TABS.length;
    const nextTab = TABS[nextIdx];
    setActiveAddTab(nextTab.id);
    document.getElementById(`add-tab-${nextTab.id}`)?.focus();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fast-add-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeAddModal();
      }}
    >
      <div className="modal-sheet">
        <div className="modal-header">
          <div>
            <h2 id="fast-add-modal-title" className="modal-title">
              Add Food
            </h2>
            {activeDate && (
              <div className="subtle-text mono">Logging to {activeDate}</div>
            )}
          </div>
          <button
            id="fast-add-close-btn"
            type="button"
            className="icon-btn"
            onClick={closeAddModal}
            aria-label="Close Add Food modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="tab-bar" role="tablist" aria-label="Food logging modes">
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const active = activeAddTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`add-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="fast-add-tabpanel"
                tabIndex={active ? 0 : -1}
                className={`tab-btn ${active ? "active" : ""}`}
                onClick={() => setActiveAddTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div
          id="fast-add-tabpanel"
          role="tabpanel"
          aria-labelledby={`add-tab-${activeAddTab}`}
          className="modal-body"
        >
          {activeAddTab === "barcode" && <BarcodeTab onDone={closeAddModal} />}
          {activeAddTab === "search" && <SearchTab onDone={closeAddModal} />}
          {activeAddTab === "ai" && <AiFoodTab onDone={closeAddModal} />}
          {activeAddTab === "quick" && <QuickAddTab onDone={closeAddModal} />}
        </div>
      </div>
    </div>
  );
}
