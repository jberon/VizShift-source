import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Filter,
  X,
  Calendar as CalendarIcon,
  HardDrive,
  Tag,
} from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import type { ConversionJob } from "@shared/schema";

export interface QueueFilters {
  status: string[];
  priority: string[];
  department: string;
  dateFrom: Date | undefined;
  dateTo: Date | undefined;
  fileSizeMin: number;
  fileSizeMax: number;
  tags: string[];
  category: string;
}

interface QueueFiltersProps {
  filters: QueueFilters;
  onFiltersChange: (filters: QueueFilters) => void;
  availableTags: string[];
  availableDepartments: string[];
  availableCategories: string[];
}

const statusOptions = [
  { value: "pending", label: "Pending" },
  { value: "parsing", label: "Parsing" },
  { value: "converting", label: "Converting" },
  { value: "generating", label: "Generating" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
];

const priorityOptions = [
  { value: "critical", label: "Critical" },
  { value: "high", label: "High" },
  { value: "normal", label: "Normal" },
  { value: "low", label: "Low" },
];

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${mb.toFixed(0)} MB`;
}

export function QueueFiltersPanel({
  filters,
  onFiltersChange,
  availableTags,
  availableDepartments,
  availableCategories,
}: QueueFiltersProps) {
  const [isOpen, setIsOpen] = useState(false);

  const activeFilterCount = [
    filters.status.length > 0,
    filters.priority.length > 0,
    filters.department !== "",
    filters.dateFrom !== undefined,
    filters.dateTo !== undefined,
    filters.fileSizeMin > 0,
    filters.fileSizeMax < 100,
    filters.tags.length > 0,
    filters.category !== "",
  ].filter(Boolean).length;

  const updateFilter = <K extends keyof QueueFilters>(
    key: K,
    value: QueueFilters[K]
  ) => {
    onFiltersChange({ ...filters, [key]: value });
  };

  const toggleArrayFilter = (
    key: "status" | "priority" | "tags",
    value: string
  ) => {
    const current = filters[key];
    const newValue = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    updateFilter(key, newValue);
  };

  const clearFilters = () => {
    onFiltersChange({
      status: [],
      priority: [],
      department: "",
      dateFrom: undefined,
      dateTo: undefined,
      fileSizeMin: 0,
      fileSizeMax: 100,
      tags: [],
      category: "",
    });
  };

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            data-testid="button-queue-filters"
          >
            <Filter className="h-4 w-4" />
            Filters
            {activeFilterCount > 0 && (
              <Badge variant="secondary" className="ml-1 px-1.5 py-0.5 text-xs">
                {activeFilterCount}
              </Badge>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-96 p-4" align="start">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-medium">Filter Dashboards</h4>
              {activeFilterCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  className="h-8 px-2 text-xs"
                  data-testid="button-clear-filters"
                >
                  Clear all
                </Button>
              )}
            </div>

            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">Status</Label>
              <div className="flex flex-wrap gap-1.5">
                {statusOptions.map((option) => (
                  <Badge
                    key={option.value}
                    variant={
                      filters.status.includes(option.value)
                        ? "default"
                        : "outline"
                    }
                    className="cursor-pointer"
                    onClick={() => toggleArrayFilter("status", option.value)}
                    data-testid={`filter-status-${option.value}`}
                  >
                    {option.label}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">Priority</Label>
              <div className="flex flex-wrap gap-1.5">
                {priorityOptions.map((option) => (
                  <Badge
                    key={option.value}
                    variant={
                      filters.priority.includes(option.value)
                        ? "default"
                        : "outline"
                    }
                    className="cursor-pointer"
                    onClick={() => toggleArrayFilter("priority", option.value)}
                    data-testid={`filter-priority-${option.value}`}
                  >
                    {option.label}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground">
                  Department
                </Label>
                <Select
                  value={filters.department}
                  onValueChange={(value) =>
                    updateFilter("department", value === "all" ? "" : value)
                  }
                >
                  <SelectTrigger
                    className="h-8"
                    data-testid="select-filter-department"
                  >
                    <SelectValue placeholder="All departments" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All departments</SelectItem>
                    {availableDepartments.map((dept) => (
                      <SelectItem key={dept} value={dept}>
                        {dept}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground">
                  Category
                </Label>
                <Select
                  value={filters.category}
                  onValueChange={(value) =>
                    updateFilter("category", value === "all" ? "" : value)
                  }
                >
                  <SelectTrigger
                    className="h-8"
                    data-testid="select-filter-category"
                  >
                    <SelectValue placeholder="All categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {availableCategories.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {cat}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground flex items-center gap-1">
                <CalendarIcon className="h-3 w-3" />
                Date Range
              </Label>
              <div className="grid grid-cols-2 gap-2">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(
                        "justify-start text-left font-normal h-8",
                        !filters.dateFrom && "text-muted-foreground"
                      )}
                      data-testid="button-date-from"
                    >
                      {filters.dateFrom
                        ? format(filters.dateFrom, "MMM d, yyyy")
                        : "From date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={filters.dateFrom}
                      onSelect={(date) => updateFilter("dateFrom", date)}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(
                        "justify-start text-left font-normal h-8",
                        !filters.dateTo && "text-muted-foreground"
                      )}
                      data-testid="button-date-to"
                    >
                      {filters.dateTo
                        ? format(filters.dateTo, "MMM d, yyyy")
                        : "To date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={filters.dateTo}
                      onSelect={(date) => updateFilter("dateTo", date)}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground flex items-center gap-1">
                <HardDrive className="h-3 w-3" />
                File Size: {formatFileSize(filters.fileSizeMin * 1024 * 1024)} -{" "}
                {formatFileSize(filters.fileSizeMax * 1024 * 1024)}
              </Label>
              <Slider
                value={[filters.fileSizeMin, filters.fileSizeMax]}
                min={0}
                max={100}
                step={1}
                onValueChange={([min, max]) => {
                  updateFilter("fileSizeMin", min);
                  updateFilter("fileSizeMax", max);
                }}
                className="py-2"
                data-testid="slider-file-size"
              />
            </div>

            {availableTags.length > 0 && (
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground flex items-center gap-1">
                  <Tag className="h-3 w-3" />
                  Tags
                </Label>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-auto">
                  {availableTags.map((tag) => (
                    <Badge
                      key={tag}
                      variant={
                        filters.tags.includes(tag) ? "default" : "outline"
                      }
                      className="cursor-pointer text-xs"
                      onClick={() => toggleArrayFilter("tags", tag)}
                      data-testid={`filter-tag-${tag}`}
                    >
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>

      {activeFilterCount > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          {filters.status.map((s) => (
            <Badge
              key={s}
              variant="secondary"
              className="gap-1 pl-2 pr-1"
            >
              {s}
              <X
                className="h-3 w-3 cursor-pointer hover:text-destructive"
                onClick={() => toggleArrayFilter("status", s)}
              />
            </Badge>
          ))}
          {filters.priority.map((p) => (
            <Badge
              key={p}
              variant="secondary"
              className="gap-1 pl-2 pr-1"
            >
              {p}
              <X
                className="h-3 w-3 cursor-pointer hover:text-destructive"
                onClick={() => toggleArrayFilter("priority", p)}
              />
            </Badge>
          ))}
          {filters.department && (
            <Badge variant="secondary" className="gap-1 pl-2 pr-1">
              {filters.department}
              <X
                className="h-3 w-3 cursor-pointer hover:text-destructive"
                onClick={() => updateFilter("department", "")}
              />
            </Badge>
          )}
          {filters.category && (
            <Badge variant="secondary" className="gap-1 pl-2 pr-1">
              {filters.category}
              <X
                className="h-3 w-3 cursor-pointer hover:text-destructive"
                onClick={() => updateFilter("category", "")}
              />
            </Badge>
          )}
          {(filters.dateFrom || filters.dateTo) && (
            <Badge variant="secondary" className="gap-1 pl-2 pr-1">
              {filters.dateFrom && format(filters.dateFrom, "MMM d")}
              {filters.dateFrom && filters.dateTo && " - "}
              {filters.dateTo && format(filters.dateTo, "MMM d")}
              <X
                className="h-3 w-3 cursor-pointer hover:text-destructive"
                onClick={() => {
                  updateFilter("dateFrom", undefined);
                  updateFilter("dateTo", undefined);
                }}
              />
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}

export const defaultFilters: QueueFilters = {
  status: [],
  priority: [],
  department: "",
  dateFrom: undefined,
  dateTo: undefined,
  fileSizeMin: 0,
  fileSizeMax: 100,
  tags: [],
  category: "",
};

export function applyFilters(
  jobs: ConversionJob[],
  filters: QueueFilters
): ConversionJob[] {
  return jobs.filter((job) => {
    if (filters.status.length > 0 && !filters.status.includes(job.status)) {
      return false;
    }

    if (
      filters.priority.length > 0 &&
      !filters.priority.includes(job.priority || "normal")
    ) {
      return false;
    }

    if (filters.department && job.department !== filters.department) {
      return false;
    }

    if (filters.category && job.category !== filters.category) {
      return false;
    }

    if (filters.dateFrom) {
      const jobDate = new Date(job.createdAt);
      if (jobDate < filters.dateFrom) {
        return false;
      }
    }

    if (filters.dateTo) {
      const jobDate = new Date(job.createdAt);
      const endOfDay = new Date(filters.dateTo);
      endOfDay.setHours(23, 59, 59, 999);
      if (jobDate > endOfDay) {
        return false;
      }
    }

    const fileSizeBytes = job.sourceFileSize || 0;
    const fileSizeMB = fileSizeBytes / (1024 * 1024);
    if (fileSizeMB < filters.fileSizeMin || fileSizeMB > filters.fileSizeMax) {
      return false;
    }

    if (filters.tags.length > 0) {
      const jobTags = job.tags || [];
      if (!filters.tags.some((tag) => jobTags.includes(tag))) {
        return false;
      }
    }

    return true;
  });
}
