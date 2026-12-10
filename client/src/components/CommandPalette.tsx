import { useState, useEffect, useMemo } from "react";
import { useLocation } from "wouter";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { Home, Search } from "lucide-react";
import { visibleNavGroups, REFERENCE_GUIDES, type NavItem } from "@/lib/routeRegistry";
import { useIsAdmin } from "@/hooks/use-is-admin";

interface PaletteCommand extends NavItem {
  category: string;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [, setLocation] = useLocation();
  // Task #517 — the palette derives from the same filtered nav groups as the
  // sidebar, so admin-only destinations disappear for non-admin sessions
  // (real session role via /api/auth/me, never the cosmetic role switcher).
  const isAdmin = useIsAdmin();

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };

    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const handleSelect = (url: string) => {
    setOpen(false);
    setLocation(url);
  };

  /**
   * Command palette entries are derived from the single route registry so the
   * palette can never drift from the sidebar. It surfaces the fully-functional
   * core nav plus the reference guides (which intentionally live only here and
   * in the Documentation page — never the sidebar).
   */
  const groupedCommands = useMemo(() => {
    const allCommands: PaletteCommand[] = [
      { title: "Home", url: "/", icon: Home, category: "Quick Actions", keywords: ["start", "main"] },
      ...visibleNavGroups(isAdmin).flatMap((group) =>
        group.items.map((i) => ({ ...i, category: group.label })),
      ),
      ...REFERENCE_GUIDES.map((i) => ({ ...i, category: "Reference Guides" })),
    ];
    const groups: Record<string, PaletteCommand[]> = {};
    allCommands.forEach((cmd) => {
      if (!groups[cmd.category]) {
        groups[cmd.category] = [];
      }
      groups[cmd.category].push(cmd);
    });
    return groups;
  }, [isAdmin]);

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Type a command or search..." data-testid="input-command-search" />
      <CommandList data-testid="list-command-results">
        <CommandEmpty data-testid="text-command-empty">No results found.</CommandEmpty>
        {Object.entries(groupedCommands).map(([category, items], index) => (
          <div key={category}>
            {index > 0 && <CommandSeparator />}
            <CommandGroup
              heading={category}
              data-testid={`group-${category.toLowerCase().replace(/\s+/g, "-")}`}
            >
              {items.map((item) => (
                <CommandItem
                  key={item.url}
                  value={`${item.title} ${item.keywords?.join(" ") || ""}`}
                  onSelect={() => handleSelect(item.url)}
                  className="gap-2"
                  data-testid={`command-item-${item.title.toLowerCase().replace(/\s+/g, "-")}`}
                >
                  <item.icon className="h-4 w-4" />
                  <span>{item.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </div>
        ))}
      </CommandList>
    </CommandDialog>
  );
}

export function CommandPaletteTrigger() {
  return (
    <Button
      variant="outline"
      onClick={() => {
        const event = new KeyboardEvent("keydown", {
          key: "k",
          metaKey: true,
          bubbles: true,
        });
        document.dispatchEvent(event);
      }}
      className="flex items-center gap-2 text-muted-foreground"
      data-testid="button-command-palette"
    >
      <Search className="h-4 w-4" />
      <span className="hidden sm:inline">Search...</span>
      <kbd className="hidden sm:inline-flex h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
        <span className="text-xs">⌘</span>K
      </kbd>
    </Button>
  );
}
