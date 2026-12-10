import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import RiskScoring from "@/pages/RiskScoring";
import AiRiskAnalyzer from "@/pages/AiRiskAnalyzer";

const TABS = [
  { value: "scoring", label: "Risk Scoring", Comp: RiskScoring },
  { value: "analyzer", label: "AI Risk Analyzer", Comp: AiRiskAnalyzer },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "scoring";
}

export default function Risk() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Risk"
        description="Score per-application migration risk and surface AI-driven predictive risk insights."
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-risk">
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value} data-testid={`tab-${t.value}`}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map(({ value, Comp }) => (
          <TabsContent key={value} value={value} data-testid={`tabcontent-${value}`}>
            <Comp />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
