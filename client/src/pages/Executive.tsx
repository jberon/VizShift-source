import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import ExecutiveDashboard from "@/pages/ExecutiveDashboard";
import ExecutiveReadout from "@/pages/ExecutiveReadout";

const TABS = [
  { value: "briefing", label: "Executive Briefing", Comp: ExecutiveDashboard },
  { value: "readout", label: "Executive Readout", Comp: ExecutiveReadout },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "briefing";
}

export default function Executive() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive"
        description="Leadership-facing migration status: the live executive briefing and the shareable executive readout."
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-executive">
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
