import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  Shield,
  Layers,
  Search,
  Wrench,
  TestTube,
} from "lucide-react";
import type { EdgeCasePattern, AnalysisResult, RlsRule, TestCase } from "./section-access-advanced/types";
import { testCases as initialTestCases } from "./section-access-advanced/data";
import { analyzeSecurityCode } from "./section-access-advanced/utils";
import { GalleryTab } from "./section-access-advanced/GalleryTab";
import { AnalyzerTab } from "./section-access-advanced/AnalyzerTab";
import { GeneratorTab } from "./section-access-advanced/GeneratorTab";
import { TestingTab } from "./section-access-advanced/TestingTab";

export default function SectionAccessAdvanced() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("gallery");
  const [selectedPattern, setSelectedPattern] = useState<EdgeCasePattern | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  
  const [analyzerCode, setAnalyzerCode] = useState("");
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  
  const [rlsRules, setRlsRules] = useState<RlsRule[]>([
    { id: "1", tableName: "DimRegion", filterExpression: "", usernameField: "UserEmail", isActive: true }
  ]);
  const [rlsUseDynamic, setRlsUseDynamic] = useState(false);
  const [rlsSecurityTable, setRlsSecurityTable] = useState("SecurityAccess");
  
  const [testCaseList, setTestCaseList] = useState<TestCase[]>(initialTestCases);

  const handleAnalyze = () => {
    if (!analyzerCode.trim()) {
      toast({
        title: "No code entered",
        description: "Please paste Section Access code to analyze",
        variant: "destructive"
      });
      return;
    }
    
    setIsAnalyzing(true);
    setTimeout(() => {
      const result = analyzeSecurityCode(analyzerCode);
      setAnalysisResult(result);
      setIsAnalyzing(false);
    }, 500);
  };

  const copyToClipboard = (text: string, label: string = "Code") => {
    navigator.clipboard.writeText(text);
    toast({ title: `${label} copied to clipboard` });
  };

  const addRlsRule = () => {
    setRlsRules([
      ...rlsRules,
      { id: Date.now().toString(), tableName: "", filterExpression: "", usernameField: "UserEmail", isActive: true }
    ]);
  };

  const removeRlsRule = (id: string) => {
    setRlsRules(rlsRules.filter(r => r.id !== id));
  };

  const updateRlsRule = (id: string, field: keyof RlsRule, value: string | boolean) => {
    setRlsRules(rlsRules.map(r => r.id === id ? { ...r, [field]: value } : r));
  };

  const generateRlsCode = () => {
    const activeRules = rlsRules.filter(r => r.isActive && r.tableName);
    if (activeRules.length === 0) {
      toast({ title: "No active rules", description: "Add at least one active table rule", variant: "destructive" });
      return "";
    }

    let code = `-- Power BI RLS Filter Expression\n-- Role: Custom Security Role\n\n`;
    
    if (rlsUseDynamic) {
      code += `-- Security Table: ${rlsSecurityTable}\n`;
      code += `-- Using dynamic security with LOOKUPVALUE\n\n`;
    }

    activeRules.forEach((rule, idx) => {
      code += `-- Table: ${rule.tableName}\n`;
      if (rlsUseDynamic) {
        code += `[${rule.usernameField}] = LOOKUPVALUE(\n`;
        code += `    ${rlsSecurityTable}[${rule.usernameField}],\n`;
        code += `    ${rlsSecurityTable}[UserEmail],\n`;
        code += `    USERPRINCIPALNAME()\n`;
        code += `)\n`;
        code += `|| LOOKUPVALUE(\n`;
        code += `    ${rlsSecurityTable}[${rule.usernameField}],\n`;
        code += `    ${rlsSecurityTable}[UserEmail],\n`;
        code += `    USERPRINCIPALNAME()\n`;
        code += `) = "*"\n`;
      } else {
        code += rule.filterExpression || `[${rule.usernameField}] = USERPRINCIPALNAME()`;
      }
      if (idx < activeRules.length - 1) code += `\n\n`;
    });

    return code;
  };

  const updateTestStatus = (id: string, status: TestCase["status"]) => {
    setTestCaseList(testCaseList.map(t => t.id === id ? { ...t, status } : t));
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Shield className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Section Access Advanced</h1>
          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/20">Edge Cases</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Complex Section Access patterns with Power BI RLS equivalents for enterprise security migration
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full grid-cols-4" data-testid="tabs-main">
          <TabsTrigger value="gallery" data-testid="tab-gallery" className="gap-2">
            <Layers className="h-4 w-4" />
            <span className="hidden sm:inline">Edge Cases Gallery</span>
            <span className="sm:hidden">Gallery</span>
          </TabsTrigger>
          <TabsTrigger value="analyzer" data-testid="tab-analyzer" className="gap-2">
            <Search className="h-4 w-4" />
            <span className="hidden sm:inline">Pattern Analyzer</span>
            <span className="sm:hidden">Analyze</span>
          </TabsTrigger>
          <TabsTrigger value="generator" data-testid="tab-generator" className="gap-2">
            <Wrench className="h-4 w-4" />
            <span className="hidden sm:inline">RLS Generator</span>
            <span className="sm:hidden">Generate</span>
          </TabsTrigger>
          <TabsTrigger value="testing" data-testid="tab-testing" className="gap-2">
            <TestTube className="h-4 w-4" />
            <span className="hidden sm:inline">Security Testing</span>
            <span className="sm:hidden">Test</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="gallery">
          <GalleryTab
            selectedPattern={selectedPattern}
            setSelectedPattern={setSelectedPattern}
            categoryFilter={categoryFilter}
            setCategoryFilter={setCategoryFilter}
            copyToClipboard={copyToClipboard}
          />
        </TabsContent>

        <TabsContent value="analyzer">
          <AnalyzerTab
            analyzerCode={analyzerCode}
            setAnalyzerCode={setAnalyzerCode}
            analysisResult={analysisResult}
            setAnalysisResult={setAnalysisResult}
            isAnalyzing={isAnalyzing}
            handleAnalyze={handleAnalyze}
          />
        </TabsContent>

        <TabsContent value="generator">
          <GeneratorTab
            rlsRules={rlsRules}
            rlsUseDynamic={rlsUseDynamic}
            rlsSecurityTable={rlsSecurityTable}
            setRlsUseDynamic={setRlsUseDynamic}
            setRlsSecurityTable={setRlsSecurityTable}
            addRlsRule={addRlsRule}
            removeRlsRule={removeRlsRule}
            updateRlsRule={updateRlsRule}
            generateRlsCode={generateRlsCode}
            copyToClipboard={copyToClipboard}
          />
        </TabsContent>

        <TabsContent value="testing">
          <TestingTab
            testCaseList={testCaseList}
            updateTestStatus={updateTestStatus}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
