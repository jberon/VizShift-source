import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import ReadinessAssessment from "@/pages/ReadinessAssessment";
import ProductionReadiness from "@/pages/ProductionReadiness";

const TABS = [
  { value: "assessment", label: "Readiness Assessment", Comp: ReadinessAssessment },
  { value: "production", label: "Production Readiness", Comp: ProductionReadiness },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "assessment";
}

export default function ReadinessHub() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Readiness"
        description="Assess organizational migration readiness and run the technical production-readiness checklist. (System/infrastructure go-live checks live under Admin → Go-Live Readiness.)"
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-readiness">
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
