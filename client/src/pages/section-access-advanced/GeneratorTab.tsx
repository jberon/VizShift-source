import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Copy,
  Info,
  Wrench,
  FileCode,
  Download,
  Plus,
  Trash2,
} from "lucide-react";
import type { RlsRule } from "./types";

interface GeneratorTabProps {
  rlsRules: RlsRule[];
  rlsUseDynamic: boolean;
  rlsSecurityTable: string;
  setRlsUseDynamic: (value: boolean) => void;
  setRlsSecurityTable: (value: string) => void;
  addRlsRule: () => void;
  removeRlsRule: (id: string) => void;
  updateRlsRule: (id: string, field: keyof RlsRule, value: string | boolean) => void;
  generateRlsCode: () => string;
  copyToClipboard: (text: string, label: string) => void;
}

export function GeneratorTab({
  rlsRules,
  rlsUseDynamic,
  rlsSecurityTable,
  setRlsUseDynamic,
  setRlsSecurityTable,
  addRlsRule,
  removeRlsRule,
  updateRlsRule,
  generateRlsCode,
  copyToClipboard,
}: GeneratorTabProps) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wrench className="h-5 w-5 text-violet-500" />
              RLS Rule Builder
            </CardTitle>
            <CardDescription>
              Configure row-level security rules for Power BI
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center space-x-2">
              <Checkbox 
                id="dynamic-rls" 
                checked={rlsUseDynamic} 
                onCheckedChange={(checked) => setRlsUseDynamic(checked === true)}
                data-testid="checkbox-dynamic-rls"
              />
              <Label htmlFor="dynamic-rls">Use Dynamic RLS with Security Table</Label>
            </div>

            {rlsUseDynamic && (
              <div>
                <Label htmlFor="security-table">Security Table Name</Label>
                <Input 
                  id="security-table"
                  value={rlsSecurityTable}
                  onChange={(e) => setRlsSecurityTable(e.target.value)}
                  placeholder="SecurityAccess"
                  className="mt-1"
                  data-testid="input-security-table"
                />
              </div>
            )}

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Table Filter Rules</Label>
                <Button variant="outline" size="sm" onClick={addRlsRule} data-testid="button-add-rule">
                  <Plus className="h-3 w-3 mr-1" />
                  Add Table
                </Button>
              </div>

              <ScrollArea className="h-64">
                <div className="space-y-3">
                  {rlsRules.map((rule, idx) => (
                    <div 
                      key={rule.id} 
                      className="p-3 border rounded-md space-y-2"
                      data-testid={`rule-${idx}`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Checkbox 
                            checked={rule.isActive} 
                            onCheckedChange={(checked) => updateRlsRule(rule.id, "isActive", checked === true)}
                            data-testid={`checkbox-rule-active-${idx}`}
                          />
                          <Label className="text-sm">Active</Label>
                        </div>
                        <Button 
                          variant="ghost" 
                          size="icon"
                          onClick={() => removeRlsRule(rule.id)}
                          className="h-7 w-7"
                          data-testid={`button-remove-rule-${idx}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                      <Input 
                        placeholder="Table Name (e.g., DimRegion)"
                        value={rule.tableName}
                        onChange={(e) => updateRlsRule(rule.id, "tableName", e.target.value)}
                        data-testid={`input-table-name-${idx}`}
                      />
                      <Input 
                        placeholder="Filter Field (e.g., Region)"
                        value={rule.usernameField}
                        onChange={(e) => updateRlsRule(rule.id, "usernameField", e.target.value)}
                        data-testid={`input-filter-field-${idx}`}
                      />
                      {!rlsUseDynamic && (
                        <Input 
                          placeholder="Custom DAX Filter Expression (optional)"
                          value={rule.filterExpression}
                          onChange={(e) => updateRlsRule(rule.id, "filterExpression", e.target.value)}
                          data-testid={`input-filter-expression-${idx}`}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>

            <div className="pt-4 border-t">
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <Info className="h-4 w-4 text-blue-500" />
                Testing Recommendations
              </h4>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>• Use "View as Roles" in Power BI Desktop to test</li>
                <li>• Test with multiple user accounts before deployment</li>
                <li>• Verify aggregate values don't expose filtered data</li>
                <li>• Check DAX measures using ALL() or REMOVEFILTERS()</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-violet-500" />
                  Generated RLS Code
                </CardTitle>
                <CardDescription>
                  DAX filter expression for Power BI security role
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button 
                  variant="outline" 
                  size="sm"
                  onClick={() => copyToClipboard(generateRlsCode(), "RLS Code")}
                  data-testid="button-copy-rls"
                >
                  <Copy className="h-3 w-3 mr-1" />
                  Copy
                </Button>
                <Button 
                  variant="outline" 
                  size="sm"
                  onClick={() => {
                    const code = generateRlsCode();
                    const blob = new Blob([code], { type: "text/plain" });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "power_bi_rls_rules.dax";
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  data-testid="button-download-rls"
                >
                  <Download className="h-3 w-3 mr-1" />
                  Download
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-80 border rounded-md">
              <pre className="p-3 text-xs font-mono bg-slate-950 text-slate-50 dark:bg-slate-900">
                {generateRlsCode() || "-- Configure table rules to generate RLS code"}
              </pre>
            </ScrollArea>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
