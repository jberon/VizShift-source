import { Badge } from "@/components/ui/badge";

const colors = [
  "bg-green-500/10 text-green-600 dark:text-green-400",
  "bg-lime-500/10 text-lime-600 dark:text-lime-400",
  "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400",
  "bg-orange-500/10 text-orange-600 dark:text-orange-400",
  "bg-red-500/10 text-red-600 dark:text-red-400"
];

export function ComplexityBadge({ level }: { level: number }) {
  return (
    <Badge className={colors[level - 1]} data-testid={`badge-complexity-${level}`}>
      {"★".repeat(level)}{"☆".repeat(5 - level)} Complexity {level}/5
    </Badge>
  );
}
