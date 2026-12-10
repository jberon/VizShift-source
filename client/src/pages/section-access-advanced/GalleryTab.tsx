import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Copy,
  AlertTriangle,
  Code2,
  Database,
  Layers,
  FileCode,
  Eye,
  BookOpen,
} from "lucide-react";
import type { EdgeCasePattern } from "./types";
import { edgeCasePatterns, categoryColors, categoryLabels } from "./data";
import { ComplexityBadge } from "./ComplexityBadge";

interface GalleryTabProps {
  selectedPattern: EdgeCasePattern | null;
  setSelectedPattern: (pattern: EdgeCasePattern | null) => void;
  categoryFilter: string;
  setCategoryFilter: (filter: string) => void;
  copyToClipboard: (text: string, label: string) => void;
}

export function GalleryTab({
  selectedPattern,
  setSelectedPattern,
  categoryFilter,
  setCategoryFilter,
  copyToClipboard,
}: GalleryTabProps) {
  const filteredPatterns = edgeCasePatterns.filter(p => 
    categoryFilter === "all" || p.category === categoryFilter
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-violet-500" />
                Edge Cases Gallery
              </CardTitle>
              <CardDescription>
                {edgeCasePatterns.length} complex Section Access patterns with migration guidance
              </CardDescription>
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-48" data-testid="select-category-filter">
                <SelectValue placeholder="Filter by category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {Object.entries(categoryLabels).map(([key, label]) => (
                  <SelectItem key={key} value={key}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2 flex-wrap mb-4">
            {Object.entries(categoryLabels).map(([key, label]) => (
              <Badge 
                key={key} 
                className={`${categoryColors[key as EdgeCasePattern["category"]]} cursor-pointer`}
                onClick={() => setCategoryFilter(key)}
                data-testid={`badge-filter-${key}`}
              >
                {label}
              </Badge>
            ))}
          </div>

          <ScrollArea className="h-[400px]">
            <div className="space-y-3">
              {filteredPatterns.map((pattern) => (
                <Card 
                  key={pattern.id} 
                  className={`cursor-pointer transition-all hover-elevate ${selectedPattern?.id === pattern.id ? 'ring-2 ring-violet-500' : ''}`}
                  onClick={() => setSelectedPattern(pattern)}
                  data-testid={`card-pattern-${pattern.id}`}
                >
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-2">
                          <Badge className={categoryColors[pattern.category]}>
                            {categoryLabels[pattern.category]}
                          </Badge>
                          <ComplexityBadge level={pattern.complexity} />
                        </div>
                        <h3 className="font-semibold text-sm mb-1">{pattern.name}</h3>
                        <p className="text-xs text-muted-foreground line-clamp-2">{pattern.description}</p>
                      </div>
                      <Button 
                        variant="ghost" 
                        size="icon"
                        onClick={(e) => { e.stopPropagation(); setSelectedPattern(pattern); }}
                        data-testid={`button-view-pattern-${pattern.id}`}
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      {selectedPattern && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-violet-500" />
                  {selectedPattern.name}
                </CardTitle>
                <CardDescription>{selectedPattern.useCase}</CardDescription>
              </div>
              <div className="flex gap-2">
                <ComplexityBadge level={selectedPattern.complexity} />
                <Badge className={categoryColors[selectedPattern.category]}>
                  {categoryLabels[selectedPattern.category]}
                </Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{selectedPattern.description}</p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
                    <Code2 className="h-4 w-4" />
                    Qlik Section Access
                  </Label>
                  <Button 
                    variant="ghost" 
                    size="sm"
                    onClick={() => copyToClipboard(selectedPattern.qlikCode, "Qlik code")}
                    data-testid="button-copy-qlik"
                  >
                    <Copy className="h-3 w-3 mr-1" />
                    Copy
                  </Button>
                </div>
                <ScrollArea className="h-64 border rounded-md">
                  <pre className="p-3 text-xs font-mono bg-slate-950 text-slate-50 dark:bg-slate-900">
                    {selectedPattern.qlikCode}
                  </pre>
                </ScrollArea>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label className="flex items-center gap-2 text-green-600 dark:text-green-400">
                    <Database className="h-4 w-4" />
                    Power BI RLS Equivalent
                  </Label>
                  <Button 
                    variant="ghost" 
                    size="sm"
                    onClick={() => copyToClipboard(selectedPattern.powerBiRls, "Power BI RLS")}
                    data-testid="button-copy-pbi"
                  >
                    <Copy className="h-3 w-3 mr-1" />
                    Copy
                  </Button>
                </div>
                <ScrollArea className="h-64 border rounded-md">
                  <pre className="p-3 text-xs font-mono bg-slate-950 text-slate-50 dark:bg-slate-900">
                    {selectedPattern.powerBiRls}
                  </pre>
                </ScrollArea>
              </div>
            </div>

            <div>
              <Label className="flex items-center gap-2 text-amber-600 dark:text-amber-400 mb-2">
                <AlertTriangle className="h-4 w-4" />
                Common Pitfalls
              </Label>
              <div className="space-y-2">
                {selectedPattern.pitfalls.map((pitfall, idx) => (
                  <div 
                    key={idx} 
                    className="flex items-start gap-2 p-2 bg-amber-500/10 rounded text-sm"
                    data-testid={`pitfall-${idx}`}
                  >
                    <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>{pitfall}</span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
