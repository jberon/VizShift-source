/**
 * Task #410 — two-way ?tab= sync.
 *
 * Tabbed pages read ?tab= once on mount (Task #405 convention) so deep
 * links open the right tab. This helper wires the reverse direction:
 * when the user clicks a tab, the address bar updates to ?tab=<value> so
 * copying the URL shares the exact tab they're looking at.
 *
 * replaceState, not pushState: tab switches must not pile up history
 * entries — Back should leave the page, not replay every tab visited.
 * The page does not remount (no router navigation), and unrelated query
 * params plus the hash survive untouched.
 */
export function urlWithTab(tab: string, href: string = window.location.href): string {
  const url = new URL(href, window.location.origin);
  url.searchParams.set("tab", tab);
  return url.pathname + url.search + url.hash;
}

export function syncTabToUrl(tab: string): void {
  window.history.replaceState({}, "", urlWithTab(tab));
}
