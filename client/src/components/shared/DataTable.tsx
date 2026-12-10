import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Search, Inbox } from "lucide-react";

interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  isLoading: boolean;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  emptyMessage?: string;
  emptyDescription?: string;
  emptyIcon?: React.ComponentType<{ className?: string }>;
  filters?: ReactNode;
  rowKey?: (row: T) => string;
  skeletonRows?: number;
}

export function DataTable<T>({
  columns,
  data,
  isLoading,
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search...",
  emptyMessage = "No results found",
  emptyDescription,
  emptyIcon: EmptyIcon = Inbox,
  filters,
  rowKey,
  skeletonRows = 3,
}: DataTableProps<T>) {
  const showSearch = onSearchChange !== undefined;

  return (
    <Card>
      {(showSearch || filters) && (
        <CardHeader>
          <div className="flex items-center gap-4 flex-wrap">
            {showSearch && (
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  data-testid="input-table-search"
                  placeholder={searchPlaceholder}
                  value={searchValue ?? ""}
                  onChange={(e) => onSearchChange?.(e.target.value)}
                  className="pl-9"
                />
              </div>
            )}
            {filters}
          </div>
        </CardHeader>
      )}
      <CardContent>
        {isLoading ? (
          <div className="space-y-4" data-testid="table-loading-skeleton">
            {Array.from({ length: skeletonRows }, (_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : data.length === 0 ? (
          <div className="text-center py-12" data-testid="table-empty-state">
            <EmptyIcon className="mx-auto h-12 w-12 text-muted-foreground" />
            <h3 className="mt-4 text-lg font-semibold">{emptyMessage}</h3>
            {emptyDescription && (
              <p className="text-muted-foreground">{emptyDescription}</p>
            )}
          </div>
        ) : (
          <Table data-testid="data-table">
            <TableHeader>
              <TableRow>
                {columns.map((col) => (
                  <TableHead key={col.key}>{col.label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row, index) => (
                <TableRow
                  key={rowKey ? rowKey(row) : index}
                  data-testid={`table-row-${rowKey ? rowKey(row) : index}`}
                >
                  {columns.map((col) => (
                    <TableCell key={col.key}>{col.render(row)}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
