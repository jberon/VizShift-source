import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import RunbookGenerator from "@/pages/RunbookGenerator";
import SummaryRunbook from "@/pages/SummaryRunbook";

const TABS = [
  { value: "generator", label: "Runbook Generator", Comp: RunbookGenerator },
  { value: "summary", label: "Summary Runbook", Comp: SummaryRunbook },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "generator";
}

export default function Runbooks() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Runbooks"
        description="Generate detailed per-job migration runbooks and a rolled-up project summary runbook."
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-runbooks">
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
