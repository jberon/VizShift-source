import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import AdoptionDashboard from "@/pages/AdoptionDashboard";
import AdoptionAnalytics from "@/pages/AdoptionAnalytics";
import UsageAnalytics from "@/pages/UsageAnalytics";

const TABS = [
  { value: "insights", label: "Adoption Insights", Comp: AdoptionDashboard },
  { value: "users", label: "User Adoption", Comp: AdoptionAnalytics },
  { value: "usage", label: "Usage Analytics", Comp: UsageAnalytics },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "insights";
}

export default function Adoption() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Adoption & Usage"
        description="How the migrated Power BI estate is being adopted and used — adoption insights, per-user adoption, and usage analytics."
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-adoption">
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
