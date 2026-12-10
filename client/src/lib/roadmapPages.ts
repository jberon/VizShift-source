import { EXPERIMENTAL_PATHS, normalizePath } from "@/lib/routeRegistry";

/**
 * Roadmap-preview routes are exactly the experimental (hidden-by-default) pages
 * from the route registry. When the experimental-tools flag is OFF they are
 * replaced by the ExperimentalGate; when it is ON, the RoadmapNotice banner
 * warns that the screen is a preview and its values may be illustrative.
 */
export const ROADMAP_PREVIEW_ROUTES: ReadonlySet<string> = EXPERIMENTAL_PATHS;

export function isRoadmapPreview(path: string): boolean {
  return ROADMAP_PREVIEW_ROUTES.has(normalizePath(path));
}
