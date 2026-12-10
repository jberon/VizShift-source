import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";

interface PageVisit {
  url: string;
  title: string;
  count: number;
  lastVisited: string;
}

interface MostUsedContextType {
  mostUsedPages: PageVisit[];
  trackPageVisit: (url: string, title: string) => void;
  getMostUsed: (limit?: number) => PageVisit[];
}

const MostUsedContext = createContext<MostUsedContextType | undefined>(undefined);

const STORAGE_KEY = "vizshift-most-used-pages";
const STORAGE_VERSION_KEY = "vizshift-most-used-version";
const CURRENT_VERSION = "2";
const MAX_TRACKED_PAGES = 20;
const MIN_DISPLAY_COUNT = 5;

const DEFAULT_PAGES: PageVisit[] = [
  { url: "/command-center", title: "Migration Command Center", count: 47, lastVisited: new Date().toISOString() },
  { url: "/expressions", title: "Expression Converter", count: 34, lastVisited: new Date().toISOString() },
  { url: "/data-sources", title: "Clinical Data Sources", count: 29, lastVisited: new Date().toISOString() },
  { url: "/validation", title: "Data Validation Suite", count: 25, lastVisited: new Date().toISOString() },
  { url: "/adoption-dashboard", title: "Adoption Analytics", count: 21, lastVisited: new Date().toISOString() },
  { url: "/executive-dashboard", title: "Executive Dashboard", count: 18, lastVisited: new Date().toISOString() },
];

function mergeWithDefaults(stored: PageVisit[]): PageVisit[] {
  const urlSet = new Set(stored.map(p => p.url));
  const missing = DEFAULT_PAGES.filter(d => !urlSet.has(d.url));
  const merged = [...stored, ...missing];
  return merged
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_TRACKED_PAGES);
}

export function MostUsedProvider({ children }: { children: ReactNode }) {
  const [mostUsedPages, setMostUsedPages] = useState<PageVisit[]>(() => {
    try {
      const storedVersion = localStorage.getItem(STORAGE_VERSION_KEY);
      const stored = localStorage.getItem(STORAGE_KEY);

      if (storedVersion !== CURRENT_VERSION) {
        localStorage.setItem(STORAGE_VERSION_KEY, CURRENT_VERSION);
        if (!stored) return DEFAULT_PAGES;
        const parsed: PageVisit[] = JSON.parse(stored);
        return mergeWithDefaults(parsed);
      }

      if (!stored) return DEFAULT_PAGES;
      const parsed: PageVisit[] = JSON.parse(stored);
      if (parsed.length === 0) return DEFAULT_PAGES;

      const sanitized = parsed.map(p => ({
        ...p,
        count: Math.min(Math.max(p.count, 1), 100)
      }));

      if (sanitized.length < MIN_DISPLAY_COUNT) {
        return mergeWithDefaults(sanitized);
      }

      return sanitized;
    } catch {
      return DEFAULT_PAGES;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(mostUsedPages));
      localStorage.setItem(STORAGE_VERSION_KEY, CURRENT_VERSION);
    } catch {
    }
  }, [mostUsedPages]);

  const trackPageVisit = useCallback((url: string, title: string) => {
    if (url === "/" || url === "/landing") return;
    
    setMostUsedPages((prev) => {
      const existing = prev.find((p) => p.url === url);
      let updated: PageVisit[];
      
      if (existing) {
        updated = prev.map((p) =>
          p.url === url
            ? { ...p, count: p.count + 1, lastVisited: new Date().toISOString(), title }
            : p
        );
      } else {
        updated = [
          ...prev,
          { url, title, count: 1, lastVisited: new Date().toISOString() },
        ];
      }

      return updated
        .sort((a, b) => b.count - a.count)
        .slice(0, MAX_TRACKED_PAGES);
    });
  }, []);

  const getMostUsed = useCallback((limit: number = 5): PageVisit[] => {
    return mostUsedPages.slice(0, limit);
  }, [mostUsedPages]);

  return (
    <MostUsedContext.Provider value={{ mostUsedPages, trackPageVisit, getMostUsed }}>
      {children}
    </MostUsedContext.Provider>
  );
}

export function useMostUsed() {
  const context = useContext(MostUsedContext);
  if (!context) {
    throw new Error("useMostUsed must be used within MostUsedProvider");
  }
  return context;
}
