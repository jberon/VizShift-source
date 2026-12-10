import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import MigrationCalculator from "@/pages/MigrationCalculator";
import TCOCalculator from "@/pages/TCOCalculator";
import CapacityPlanningCalculator from "@/pages/CapacityPlanningCalculator";
import LicenseCostOptimizer from "@/pages/LicenseCostOptimizer";

const TABS = [
  { value: "effort", label: "Migration Effort", Comp: MigrationCalculator },
  { value: "tco", label: "TCO & Cost", Comp: TCOCalculator },
  { value: "capacity", label: "Capacity Planning", Comp: CapacityPlanningCalculator },
  { value: "license", label: "License Optimizer", Comp: LicenseCostOptimizer },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "effort";
}

export default function Calculators() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Calculators"
        description="Estimate effort, total cost of ownership, Power BI/Fabric capacity, and license optimization — all in one place."
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-calculators">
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
