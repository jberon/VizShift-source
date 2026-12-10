import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

interface DemoModeContextType {
  isDemoMode: boolean;
  toggleDemoMode: () => void;
  isLocked: boolean;
  /** Re-probe /api/portal-status (e.g. after loading/removing sample data). */
  refresh: () => Promise<void>;
}

const DemoModeContext = createContext<DemoModeContextType | undefined>(undefined);

export function DemoModeProvider({ children }: { children: ReactNode }) {
  // Demo mode has two independent sources, both reported by the public
  // `GET /api/portal-status` probe:
  //
  // 1. `portalOnly` — the hosted/online preview build (PORTAL_ONLY=true).
  //    Locked: the banner cannot be dismissed and the download CTA shows.
  // 2. `demoData` — an admin loaded the bundled sample apps via
  //    Settings → Sample data (works on ANY install, incl. on-prem).
  //    Unlocked: banner is dismissible, data is removable in Settings.
  //
  // An on-prem install with no sample data loaded stays demo-off: no
  // toggle, no banner, no opt-in.
  const [portalOnly, setPortalOnly] = useState(false);
  const [demoData, setDemoData] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/portal-status", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setPortalOnly(data?.portalOnly === true);
      setDemoData(data?.demoData === true);
    } catch {
      // ignore — on-prem stays demo-off
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Toggle is a no-op everywhere; kept for back-compat with consumers.
  const toggleDemoMode = () => {};

  return (
    <DemoModeContext.Provider
      value={{
        isDemoMode: portalOnly || demoData,
        toggleDemoMode,
        isLocked: portalOnly,
        refresh,
      }}
    >
      {children}
    </DemoModeContext.Provider>
  );
}

export function useDemoMode() {
  const context = useContext(DemoModeContext);
  if (!context) {
    throw new Error("useDemoMode must be used within a DemoModeProvider");
  }
  return context;
}
