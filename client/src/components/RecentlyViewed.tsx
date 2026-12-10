import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Clock, FileText, Database, BarChart3, X, ArrowRight } from "lucide-react";
import { Link, useLocation } from "wouter";
import { adoptLegacyLocalStorageKey, jsonArrayOf } from "@/lib/legacyStateImport";

const RECENT_KEY = "vizshift-recently-viewed";
/** Pre-rename (QlikShift-era) key — imported once on upgrade, then removed. */
const LEGACY_RECENT_KEY = "qlikshift-recently-viewed";

interface RecentItem {
  path: string;
  title: string;
  type: "page" | "dashboard" | "report" | "data-source";
  timestamp: number;
}

const pageNames: Record<string, { title: string; type: RecentItem["type"] }> = {
  "/dashboard": { title: "Dashboard", type: "page" },
  "/queue": { title: "Conversion Queue", type: "page" },
  "/reports": { title: "Conversion Reports", type: "report" },
  "/data-sources": { title: "Data Sources", type: "data-source" },
  "/dependencies": { title: "Dependencies", type: "page" },
  "/expressions": { title: "Expressions", type: "page" },
  "/roadmap": { title: "Migration Roadmap", type: "page" },
  "/executive": { title: "Executive Dashboard", type: "dashboard" },
  "/adoption-dashboard": { title: "Adoption Dashboard", type: "dashboard" },
  "/performance-benchmarking": { title: "Performance Benchmarking", type: "dashboard" },
  "/license-optimizer": { title: "License Optimizer", type: "page" },
  "/governance-center": { title: "Governance Center", type: "page" },
  "/status-portal": { title: "Status Portal", type: "dashboard" },
  "/collaboration-hub": { title: "Collaboration Hub", type: "page" },
  "/regression-testing": { title: "Regression Testing", type: "page" },
  "/mobile-preview": { title: "Mobile Preview", type: "page" },
  "/readiness-assessment": { title: "Readiness Assessment", type: "page" },
  "/calculator": { title: "Migration Calculator", type: "page" },
  "/ai-assistant": { title: "AI Assistant", type: "page" },
};

const typeIcons: Record<RecentItem["type"], React.ElementType> = {
  page: FileText,
  dashboard: BarChart3,
  report: FileText,
  "data-source": Database,
};

/** Shape check for one persisted recent item (legacy import validation). */
function isStoredRecentItem(el: unknown): boolean {
  if (typeof el !== "object" || el === null) return false;
  const item = el as Record<string, unknown>;
  return (
    typeof item.path === "string" &&
    typeof item.title === "string" &&
    typeof item.type === "string" &&
    item.type in typeIcons &&
    typeof item.timestamp === "number"
  );
}

/** One-time upgrade carry-over; never overwrites an existing VizShift key. */
function adoptLegacyRecentlyViewed(): void {
  adoptLegacyLocalStorageKey(RECENT_KEY, LEGACY_RECENT_KEY, jsonArrayOf(isStoredRecentItem));
}

export function useRecentlyViewed() {
  const [location] = useLocation();
  
  useEffect(() => {
    if (location === "/" || !pageNames[location]) return;
    
    adoptLegacyRecentlyViewed();
    const stored = localStorage.getItem(RECENT_KEY);
    const items: RecentItem[] = stored ? JSON.parse(stored) : [];
    
    const filtered = items.filter(item => item.path !== location);
    const pageInfo = pageNames[location];
    
    const newItem: RecentItem = {
      path: location,
      title: pageInfo.title,
      type: pageInfo.type,
      timestamp: Date.now()
    };
    
    const updated = [newItem, ...filtered].slice(0, 10);
    localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
  }, [location]);
}

export function RecentlyViewed() {
  const [items, setItems] = useState<RecentItem[]>([]);

  useEffect(() => {
    adoptLegacyRecentlyViewed();
    const stored = localStorage.getItem(RECENT_KEY);
    if (stored) {
      setItems(JSON.parse(stored));
    }
  }, []);

  const clearRecent = () => {
    localStorage.removeItem(RECENT_KEY);
    setItems([]);
  };

  const formatTimeAgo = (timestamp: number) => {
    const diff = Date.now() - timestamp;
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);
    
    if (minutes < 1) return "Just now";
    if (minutes < 60) return `${minutes}m ago`;
    if (hours < 24) return `${hours}h ago`;
    return `${days}d ago`;
  };

  if (items.length === 0) {
    return null;
  }

  return (
    <Card data-testid="recently-viewed">
      <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Clock className="h-4 w-4" />
          Recently Viewed
        </CardTitle>
        <Button 
          variant="ghost" 
          size="sm" 
          onClick={clearRecent}
          className="h-7 text-xs text-muted-foreground"
          data-testid="button-clear-recent"
        >
          <X className="h-3 w-3 mr-1" />
          Clear
        </Button>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {items.slice(0, 5).map((item) => {
            const Icon = typeIcons[item.type];
            
            return (
              <Link key={item.path} href={item.path}>
                <div 
                  className="flex items-center justify-between p-2 rounded-md hover-elevate cursor-pointer group"
                  data-testid={`recent-item-${item.path.slice(1)}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-md bg-muted">
                      <Icon className="h-4 w-4 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">{item.title}</p>
                      <p className="text-xs text-muted-foreground">{formatTimeAgo(item.timestamp)}</p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              </Link>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
