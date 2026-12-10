import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import RoiTracking from "@/pages/RoiTracking";
import MigrationROITracker from "@/pages/MigrationROITracker";

const TABS = [
  { value: "tracking", label: "ROI & Cost Tracking", Comp: RoiTracking },
  { value: "tracker", label: "ROI Modeler", Comp: MigrationROITracker },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "tracking";
}

export default function Roi() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="ROI"
        description="Track realized migration ROI and cost savings, and model what-if ROI scenarios."
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-roi">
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
