import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Search, FileText, Database, Code2, LayoutDashboard } from "lucide-react";
import type { ConversionJob, DataSource, Expression } from "@shared/schema";

export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [, setLocation] = useLocation();

  const { data: jobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const { data: dataSources } = useQuery<DataSource[]>({
    queryKey: ["/api/data-sources"],
  });

  const { data: expressions } = useQuery<Expression[]>({
    queryKey: ["/api/expressions"],
  });

  const filteredJobs = jobs?.filter((job) =>
    job.name.toLowerCase().includes(search.toLowerCase()) ||
    job.department?.toLowerCase().includes(search.toLowerCase())
  ).slice(0, 5) || [];

  const filteredSources = dataSources?.filter((source) =>
    source.name.toLowerCase().includes(search.toLowerCase()) ||
    source.host?.toLowerCase().includes(search.toLowerCase())
  ).slice(0, 3) || [];

  const filteredExpressions = expressions?.filter((expr) =>
    expr.name.toLowerCase().includes(search.toLowerCase()) ||
    expr.qlikExpression.toLowerCase().includes(search.toLowerCase())
  ).slice(0, 3) || [];

  const hasResults = filteredJobs.length > 0 || filteredSources.length > 0 || filteredExpressions.length > 0;

  const handleSelect = (type: string, id?: string) => {
    setOpen(false);
    setSearch("");
    switch (type) {
      case "job":
        setLocation("/queue");
        break;
      case "source":
        setLocation("/data-sources");
        break;
      case "expression":
        setLocation("/expressions");
        break;
    }
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "/" && !e.metaKey && !e.ctrlKey) {
        const target = e.target as HTMLElement;
        if (target.tagName !== "INPUT" && target.tagName !== "TEXTAREA") {
          e.preventDefault();
          setOpen(true);
        }
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="w-48 md:w-64 justify-start text-muted-foreground"
          data-testid="button-global-search"
        >
          <Search className="mr-2 h-4 w-4" />
          <span className="hidden sm:inline">Search...</span>
          <kbd className="ml-auto pointer-events-none hidden h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-mono text-xs font-medium opacity-100 sm:flex">
            ⌘K
          </kbd>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search dashboards, sources, expressions..."
            value={search}
            onValueChange={setSearch}
            data-testid="input-global-search"
          />
          <CommandList>
            {!search && (
              <CommandEmpty>Type to search across the platform...</CommandEmpty>
            )}
            {search && !hasResults && (
              <CommandEmpty>No results found.</CommandEmpty>
            )}
            {filteredJobs.length > 0 && (
              <CommandGroup heading="Dashboards">
                {filteredJobs.map((job) => (
                  <CommandItem
                    key={job.id}
                    onSelect={() => handleSelect("job", job.id)}
                    className="cursor-pointer"
                    data-testid={`search-result-job-${job.id}`}
                  >
                    <LayoutDashboard className="mr-2 h-4 w-4 text-muted-foreground" />
                    <div className="flex flex-col">
                      <span className="font-medium">{job.name}</span>
                      <span className="text-xs text-muted-foreground">{job.department}</span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {filteredSources.length > 0 && (
              <CommandGroup heading="Data Sources">
                {filteredSources.map((source) => (
                  <CommandItem
                    key={source.id}
                    onSelect={() => handleSelect("source", source.id)}
                    className="cursor-pointer"
                    data-testid={`search-result-source-${source.id}`}
                  >
                    <Database className="mr-2 h-4 w-4 text-muted-foreground" />
                    <div className="flex flex-col">
                      <span className="font-medium">{source.name}</span>
                      <span className="text-xs text-muted-foreground">{source.host}</span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {filteredExpressions.length > 0 && (
              <CommandGroup heading="Expressions">
                {filteredExpressions.map((expr) => (
                  <CommandItem
                    key={expr.id}
                    onSelect={() => handleSelect("expression", expr.id)}
                    className="cursor-pointer"
                    data-testid={`search-result-expr-${expr.id}`}
                  >
                    <Code2 className="mr-2 h-4 w-4 text-muted-foreground" />
                    <div className="flex flex-col">
                      <span className="font-medium">{expr.name}</span>
                      <span className="text-xs text-muted-foreground truncate max-w-48">{expr.qlikExpression}</span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
