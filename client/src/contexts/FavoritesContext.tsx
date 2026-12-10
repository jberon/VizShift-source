import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { adoptLegacyLocalStorageKey, jsonArrayOf } from "@/lib/legacyStateImport";

const FAVORITES_KEY = "vizshift-favorites";
/** Pre-rename (QlikShift-era) key — imported once on upgrade, then removed. */
const LEGACY_FAVORITES_KEY = "qlikshift-favorites";

interface FavoritesContextType {
  favorites: string[];
  addFavorite: (id: string) => void;
  removeFavorite: (id: string) => void;
  isFavorite: (id: string) => boolean;
  toggleFavorite: (id: string) => void;
}

const FavoritesContext = createContext<FavoritesContextType | undefined>(undefined);

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [favorites, setFavorites] = useState<string[]>(() => {
    // One-time upgrade carry-over before the first read; never overwrites
    // an existing VizShift key.
    adoptLegacyLocalStorageKey(
      FAVORITES_KEY,
      LEGACY_FAVORITES_KEY,
      jsonArrayOf((el) => typeof el === "string"),
    );
    const stored = localStorage.getItem(FAVORITES_KEY);
    return stored ? JSON.parse(stored) : [];
  });

  useEffect(() => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  }, [favorites]);

  const addFavorite = (id: string) => {
    setFavorites((prev) => Array.from(new Set([...prev, id])));
  };

  const removeFavorite = (id: string) => {
    setFavorites((prev) => prev.filter((f) => f !== id));
  };

  const isFavorite = (id: string) => favorites.includes(id);

  const toggleFavorite = (id: string) => {
    if (isFavorite(id)) {
      removeFavorite(id);
    } else {
      addFavorite(id);
    }
  };

  return (
    <FavoritesContext.Provider value={{ favorites, addFavorite, removeFavorite, isFavorite, toggleFavorite }}>
      {children}
    </FavoritesContext.Provider>
  );
}

export function useFavorites() {
  const context = useContext(FavoritesContext);
  if (!context) {
    throw new Error("useFavorites must be used within a FavoritesProvider");
  }
  return context;
}
