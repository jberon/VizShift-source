import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
} from "react";

/**
 * User-level UI preferences that persist in localStorage.
 *
 * Currently the only preference is `experimentalTools` — an off-by-default flag
 * that reveals preview / in-progress screens which are hidden from the default
 * navigation (see `client/src/lib/routeRegistry.ts`). Hiding (not deleting)
 * keeps the change reversible: flipping this on restores every gated route.
 *
 * IMPORTANT: `usePreferences()` returns a safe default when no provider is
 * mounted (rather than throwing like `useUserRole`). Component/page unit tests
 * render individual widgets without wrapping them in this provider, and an
 * absent preference is a benign "feature off" state — not a programming error.
 */
const STORAGE_KEY = "qs.experimentalTools";

interface PreferencesValue {
  experimentalTools: boolean;
  setExperimentalTools: (value: boolean) => void;
  toggleExperimentalTools: () => void;
}

const DEFAULT_VALUE: PreferencesValue = {
  experimentalTools: false,
  setExperimentalTools: () => {},
  toggleExperimentalTools: () => {},
};

function readInitial(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function persist(value: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? "true" : "false");
  } catch {
    // localStorage unavailable (private mode / SSR) — in-memory state still works.
  }
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [experimentalTools, setState] = useState<boolean>(readInitial);

  const setExperimentalTools = useCallback((value: boolean) => {
    setState(value);
    persist(value);
  }, []);

  const toggleExperimentalTools = useCallback(() => {
    setState((prev) => {
      const next = !prev;
      persist(next);
      return next;
    });
  }, []);

  // Keep multiple open tabs in sync when the flag flips.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setState(e.newValue === "true");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return (
    <PreferencesContext.Provider
      value={{ experimentalTools, setExperimentalTools, toggleExperimentalTools }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesValue {
  const ctx = useContext(PreferencesContext);
  return ctx ?? DEFAULT_VALUE;
}
