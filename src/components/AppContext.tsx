"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { getLocalToday } from "@/lib/date";
import { syncLocalCacheFromServer } from "@/lib/local-cache";

export type AddFoodTab = "barcode" | "search" | "ai" | "quick";

const LAST_TAB_KEY = "macropulse_last_add_tab";

interface AppContextValue {
  today: string | null;
  activeDate: string | null;
  setActiveDate: (date: string) => void;
  isAddModalOpen: boolean;
  activeAddTab: AddFoodTab;
  setActiveAddTab: (tab: AddFoodTab) => void;
  openAddModal: (tab?: AddFoodTab) => void;
  closeAddModal: () => void;
  dataVersion: number;
  notifyDataChanged: () => void;
  isOnboardingOpen: boolean;
  setIsOnboardingOpen: (open: boolean) => void;
  passcodeLocked: boolean;
  setPasscodeLocked: (locked: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [today, setToday] = useState<string | null>(null);
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [activeAddTab, setActiveAddTabState] = useState<AddFoodTab>("search");
  const [dataVersion, setDataVersion] = useState(0);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [passcodeLocked, setPasscodeLocked] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      const localToday = getLocalToday();
      setToday(localToday);
      setActiveDate((prev) => prev ?? localToday);

      try {
        const savedTab = localStorage.getItem(LAST_TAB_KEY);
        if (
          savedTab === "barcode" ||
          savedTab === "search" ||
          savedTab === "ai" ||
          savedTab === "quick"
        ) {
          setActiveAddTabState(savedTab);
        }
      } catch {
        // ignore localStorage errors
      }
    });

    syncLocalCacheFromServer().catch(() => {
      // ignore if passcode locked or offline on first load
    });
  }, []);

  // Roll `today` (and default activeDate if still pointing at prior today) across midnight
  useEffect(() => {
    const checkRollover = () => {
      if (document.visibilityState === "hidden") return;
      const latestToday = getLocalToday();
      setToday((prevToday) => {
        if (prevToday && prevToday !== latestToday) {
          setActiveDate((prevActive) =>
            prevActive === prevToday ? latestToday : prevActive
          );
        }
        return latestToday;
      });
    };

    document.addEventListener("visibilitychange", checkRollover);
    window.addEventListener("focus", checkRollover);
    return () => {
      document.removeEventListener("visibilitychange", checkRollover);
      window.removeEventListener("focus", checkRollover);
    };
  }, []);

  const setActiveAddTab = useCallback((tab: AddFoodTab) => {
    setActiveAddTabState(tab);
    try {
      localStorage.setItem(LAST_TAB_KEY, tab);
    } catch {
      // ignore
    }
  }, []);

  const openAddModal = useCallback(
    (tab?: AddFoodTab) => {
      if (tab) {
        setActiveAddTab(tab);
      }
      setIsAddModalOpen(true);
    },
    [setActiveAddTab]
  );

  const closeAddModal = useCallback(() => {
    setIsAddModalOpen(false);
  }, []);

  const notifyDataChanged = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const value = useMemo(
    () => ({
      today,
      activeDate,
      setActiveDate,
      isAddModalOpen,
      activeAddTab,
      setActiveAddTab,
      openAddModal,
      closeAddModal,
      dataVersion,
      notifyDataChanged,
      isOnboardingOpen,
      setIsOnboardingOpen,
      passcodeLocked,
      setPasscodeLocked,
    }),
    [
      today,
      activeDate,
      isAddModalOpen,
      activeAddTab,
      setActiveAddTab,
      openAddModal,
      closeAddModal,
      dataVersion,
      notifyDataChanged,
      isOnboardingOpen,
      passcodeLocked,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useAppContext must be used inside AppProvider");
  }
  return ctx;
}
