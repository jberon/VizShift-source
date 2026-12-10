import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ChevronDown,
  Trash2,
  Flag,
  FolderOpen,
  Download,
  CheckSquare,
  Square,
  MinusSquare,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface BulkActionsProps {
  totalItems: number;
  selectedIds: Set<string>;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onDeleteSelected: () => void;
  onChangePriority: (priority: string) => void;
  onChangeCategory: (category: string) => void;
  onDownloadSelected: () => void;
  availableCategories: string[];
  hasCompletedSelected: boolean;
}

export function BulkActionsBar({
  totalItems,
  selectedIds,
  onSelectAll,
  onDeselectAll,
  onDeleteSelected,
  onChangePriority,
  onChangeCategory,
  onDownloadSelected,
  availableCategories,
  hasCompletedSelected,
}: BulkActionsProps) {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const selectedCount = selectedIds.size;
  const allSelected = selectedCount === totalItems && totalItems > 0;
  const someSelected = selectedCount > 0 && selectedCount < totalItems;

  if (selectedCount === 0) {
    return null;
  }

  return (
    <>
      <div
        className="sticky top-0 z-10 flex items-center gap-3 rounded-lg border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 p-3 shadow-sm"
        data-testid="bulk-actions-bar"
      >
        <div className="flex items-center gap-2">
          <Checkbox
            checked={allSelected}
            onCheckedChange={() => {
              if (allSelected || someSelected) {
                onDeselectAll();
              } else {
                onSelectAll();
              }
            }}
            data-testid="checkbox-select-all"
          />
          <span className="text-sm font-medium">
            {selectedCount} of {totalItems} selected
          </span>
        </div>

        <div className="flex-1" />

        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                data-testid="button-bulk-priority"
              >
                <Flag className="h-4 w-4" />
                Set Priority
                <ChevronDown className="h-3 w-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                onClick={() => onChangePriority("critical")}
                data-testid="bulk-priority-critical"
              >
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-destructive" />
                  Critical
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onChangePriority("high")}
                data-testid="bulk-priority-high"
              >
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-orange-500" />
                  High
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onChangePriority("normal")}
                data-testid="bulk-priority-normal"
              >
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-blue-500" />
                  Normal
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onChangePriority("low")}
                data-testid="bulk-priority-low"
              >
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-muted-foreground" />
                  Low
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                data-testid="button-bulk-category"
              >
                <FolderOpen className="h-4 w-4" />
                Set Category
                <ChevronDown className="h-3 w-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {availableCategories.map((category) => (
                <DropdownMenuItem
                  key={category}
                  onClick={() => onChangeCategory(category)}
                  data-testid={`bulk-category-${category.toLowerCase().replace(/\s+/g, "-")}`}
                >
                  {category}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => onChangeCategory("")}
                data-testid="bulk-category-none"
              >
                <span className="text-muted-foreground">No category</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {hasCompletedSelected && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1"
              onClick={onDownloadSelected}
              data-testid="button-bulk-download"
            >
              <Download className="h-4 w-4" />
              Download
            </Button>
          )}

          <Button
            variant="destructive"
            size="sm"
            className="gap-1"
            onClick={() => setShowDeleteDialog(true)}
            data-testid="button-bulk-delete"
          >
            <Trash2 className="h-4 w-4" />
            Delete
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={onDeselectAll}
            data-testid="button-deselect-all"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {selectedCount} dashboards?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. This will permanently delete the
              selected dashboards and remove their conversion data from the
              system.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onDeleteSelected();
                setShowDeleteDialog(false);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

interface SelectableRowProps {
  id: string;
  isSelected: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}

export function SelectableRow({
  id,
  isSelected,
  onToggle,
  children,
}: SelectableRowProps) {
  return (
    <div className={cn("flex items-center gap-2", isSelected && "bg-primary/5 rounded-lg")}>
      <Checkbox
        checked={isSelected}
        onCheckedChange={() => onToggle(id)}
        className="ml-2"
        data-testid={`checkbox-select-${id}`}
      />
      <div className="flex-1">{children}</div>
    </div>
  );
}
