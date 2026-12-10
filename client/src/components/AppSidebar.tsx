import { useMemo, useState } from "react";
import { useLocation, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { useFavorites } from "@/contexts/FavoritesContext";
import { useMostUsed } from "@/contexts/MostUsedContext";
import { Badge } from "@/components/ui/badge";
import { pollingInterval } from "@/lib/queryClient";
import { useIsAdmin } from "@/hooks/use-is-admin";
import type { ConversionJob } from "@shared/schema";
import { MOVEMENT_SUMMARY_API_PATH, type MovementSummary } from "@shared/movementSummary";
import { visibleNavGroups, REFERENCE_GUIDES, type NavItem } from "@/lib/routeRegistry";
import {
  Zap,
  Search,
  X,
  Star,
  TrendingUp,
  Activity,
  AlertTriangle,
  Clock,
  FileText,
  Shield,
} from "lucide-react";

/** Stable, url-derived slug for nav test ids (e.g. "/admin/readiness" → "admin-readiness"). */
function navSlug(url: string): string {
  return url.slice(1).split("?")[0].replace(/\//g, "-") || "home";
}

/** Flat, de-duplicated search index: core nav (grouped) + reference guides. */
interface SearchItem extends NavItem {
  section: string;
}

export function AppSidebar() {
  const [location] = useLocation();
  const { favorites } = useFavorites();
  const { getMostUsed } = useMostUsed();

  const [filter, setFilter] = useState("");

  const { data: jobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const favoriteJobs = jobs?.filter((job) => favorites.includes(job.id)) || [];
  const failedJobs = jobs?.filter((job) => job.status === "failed") || [];
  const pendingJobs = jobs?.filter((job) => job.status === "pending") || [];

  // Task #508 — movement attention from SERVER verdicts (the summary
  // endpoint counts persisted freshness assessments and Microsoft-reported
  // run statuses; nothing is re-derived here). Endpoint unavailable or
  // non-admin → no data → no badges. Never a fabricated zero.
  // Task #516 — admin-gated endpoint: only poll when the real session says
  // admin, so non-admin browsers fire zero doomed 403 requests.
  const isAdmin = useIsAdmin();
  const { data: movementData } = useQuery<{ ok: boolean; summary: MovementSummary }>({
    queryKey: [MOVEMENT_SUMMARY_API_PATH],
    refetchInterval: pollingInterval(60000),
    enabled: isAdmin,
  });
  const movementCounts =
    movementData && typeof movementData === "object" && !Array.isArray(movementData)
      ? movementData.summary?.counts
      : undefined;
  const staleLandings = movementCounts?.stale ?? 0;
  const failedMoves = movementCounts?.runFailed ?? 0;
  const mostUsedPages = getMostUsed(5);

  // Task #517 — nav (and the search index derived from it) hides admin-only
  // destinations unless the REAL session says admin, so non-admins never see
  // links whose pages would just 403.
  const navGroups = useMemo(() => visibleNavGroups(isAdmin), [isAdmin]);
  const searchableItems = useMemo<SearchItem[]>(
    () => [
      ...navGroups.flatMap((group) =>
        group.items.map((i) => ({ ...i, section: group.label })),
      ),
      ...REFERENCE_GUIDES.map((i) => ({ ...i, section: "Reference Guides" })),
    ],
    [navGroups],
  );

  const query = filter.trim().toLowerCase();
  const isSearching = query.length > 0;
  const searchResults = useMemo(() => {
    if (!query) return [];
    const seen = new Set<string>();
    return searchableItems.filter((item) => {
      if (seen.has(item.url)) return false;
      const haystack = [item.title, item.section, ...(item.keywords ?? [])]
        .join(" ")
        .toLowerCase();
      if (haystack.includes(query)) {
        seen.add(item.url);
        return true;
      }
      return false;
    });
  }, [query, searchableItems]);

  return (
    <Sidebar>
      <SidebarHeader className="border-b border-sidebar-border px-4 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary">
            <Zap className="h-5 w-5 text-primary-foreground" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-sidebar-foreground">VizShift</h1>
            <p className="text-xs text-muted-foreground">Enterprise Migration</p>
          </div>
        </div>
      </SidebarHeader>

      <SidebarContent>
        {/* Universal search — spans the full navigable surface */}
        <SidebarGroup className="pb-0">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search tools…"
              aria-label="Search tools"
              data-testid="input-sidebar-search"
              className="h-9 w-full rounded-md border border-sidebar-border bg-background pl-8 pr-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => setFilter("")}
                aria-label="Clear search"
                data-testid="button-clear-search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover-elevate"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </SidebarGroup>

        {isSearching ? (
          <SidebarGroup>
            <SidebarGroupLabel className="flex items-center gap-1">
              <Search className="h-3 w-3" />
              {searchResults.length} result{searchResults.length === 1 ? "" : "s"}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {searchResults.map((item) => (
                  <SidebarMenuItem key={item.url}>
                    <SidebarMenuButton asChild isActive={location === item.url}>
                      <Link href={item.url} data-testid={`nav-search-${navSlug(item.url)}`}>
                        <item.icon className="h-4 w-4" />
                        <span>{item.title}</span>
                        <span className="ml-auto truncate pl-2 text-[10px] text-muted-foreground">
                          {item.section}
                        </span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
                {searchResults.length === 0 && (
                  <p
                    className="px-2 py-1.5 text-xs text-muted-foreground"
                    data-testid="text-no-results"
                  >
                    No tools match "{filter.trim()}".
                  </p>
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : (
          <>
            {/* Curated, fully-functional navigation, grouped by workflow phase */}
            {navGroups.map((group) => (
              <SidebarGroup key={group.label}>
                <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {group.items.map((item) => (
                      <SidebarMenuItem key={item.url}>
                        <SidebarMenuButton asChild isActive={location === item.url}>
                          <Link href={item.url} data-testid={`nav-${navSlug(item.url)}`}>
                            <item.icon className="h-4 w-4" />
                            <span>{item.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}

            {/* Favorites Section */}
            {favoriteJobs.length > 0 && (
              <SidebarGroup>
                <SidebarGroupLabel>
                  <Star className="h-3 w-3 mr-1 fill-yellow-500 text-yellow-500" />
                  Favorites
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {favoriteJobs.slice(0, 5).map((job) => (
                      <SidebarMenuItem key={job.id}>
                        <SidebarMenuButton asChild className="text-xs">
                          <Link href="/queue" data-testid={`nav-favorite-${job.id}`}>
                            <FileText className="h-3 w-3" />
                            <span className="truncate">{job.name}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                    {favoriteJobs.length > 5 && (
                      <SidebarMenuItem>
                        <span className="text-xs text-muted-foreground px-2">
                          +{favoriteJobs.length - 5} more
                        </span>
                      </SidebarMenuItem>
                    )}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            )}

            {/* Most Used Section */}
            {mostUsedPages.length > 0 && (
              <SidebarGroup>
                <SidebarGroupLabel className="flex items-center gap-1">
                  <TrendingUp className="h-3 w-3" />
                  Most Used
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {mostUsedPages.map((page) => (
                      <SidebarMenuItem key={page.url}>
                        <SidebarMenuButton
                          asChild
                          isActive={location === page.url}
                          className="text-xs"
                        >
                          <Link href={page.url} data-testid={`nav-most-used-${navSlug(page.url)}`}>
                            <Activity className="h-3 w-3" />
                            <span className="truncate">{page.title}</span>
                            <Badge
                              variant="secondary"
                              className="ml-auto text-[10px] px-1 py-0"
                            >
                              {page.count}
                            </Badge>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            )}

            {/* Status Alerts */}
            {(failedJobs.length > 0 ||
              pendingJobs.length > 0 ||
              staleLandings > 0 ||
              failedMoves > 0) && (
              <SidebarGroup>
                <SidebarGroupLabel className="flex items-center gap-1 text-amber-600">
                  <AlertTriangle className="h-3 w-3" />
                  Attention Needed
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {failedJobs.length > 0 && (
                      <SidebarMenuItem>
                        <SidebarMenuButton asChild className="text-xs">
                          <Link href="/queue" data-testid="nav-failed-jobs">
                            <AlertTriangle className="h-3 w-3 text-red-500" />
                            <span>Failed Jobs</span>
                            <Badge
                              variant="destructive"
                              className="ml-auto text-[10px] px-1.5 py-0"
                            >
                              {failedJobs.length}
                            </Badge>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                    {pendingJobs.length > 0 && (
                      <SidebarMenuItem>
                        <SidebarMenuButton asChild className="text-xs">
                          <Link href="/queue" data-testid="nav-pending-jobs">
                            <Clock className="h-3 w-3 text-amber-500" />
                            <span>Pending Jobs</span>
                            <Badge
                              variant="outline"
                              className="ml-auto text-[10px] px-1.5 py-0 border-amber-500 text-amber-600"
                            >
                              {pendingJobs.length}
                            </Badge>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                    {staleLandings > 0 && (
                      <SidebarMenuItem>
                        <SidebarMenuButton asChild className="text-xs">
                          <Link
                            href="/admin/data-movement?freshness=stale"
                            data-testid="nav-stale-landings"
                          >
                            <Clock className="h-3 w-3 text-amber-500" />
                            <span>Stale Landings</span>
                            <Badge
                              variant="outline"
                              className="ml-auto text-[10px] px-1.5 py-0 border-amber-500 text-amber-600"
                            >
                              {staleLandings}
                            </Badge>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                    {failedMoves > 0 && (
                      <SidebarMenuItem>
                        <SidebarMenuButton asChild className="text-xs">
                          <Link href="/admin/data-movement" data-testid="nav-failed-moves">
                            <AlertTriangle className="h-3 w-3 text-red-500" />
                            <span>Failed Moves</span>
                            <Badge
                              variant="destructive"
                              className="ml-auto text-[10px] px-1.5 py-0"
                            >
                              {failedMoves}
                            </Badge>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            )}
          </>
        )}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Shield className="h-3.5 w-3.5" />
          <span>Self-Hosted</span>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
