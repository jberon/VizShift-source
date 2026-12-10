import { useState } from "react";
import { syncTabToUrl } from "@/lib/tabUrlSync";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import MigrationRoadmap from "@/pages/MigrationRoadmap";
import TimelineGenerator from "@/pages/TimelineGenerator";
import MigrationPlaybooks from "@/pages/MigrationPlaybooks";
import EngagementModel from "@/pages/EngagementModel";

const TABS = [
  { value: "roadmap", label: "Roadmap", Comp: MigrationRoadmap },
  { value: "timeline", label: "Timeline", Comp: TimelineGenerator },
  { value: "playbooks", label: "Playbooks", Comp: MigrationPlaybooks },
  { value: "engagement", label: "Engagement Model", Comp: EngagementModel },
] as const;

function initialTab(): string {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.value === t) ? (t as string) : "roadmap";
}

export default function Planning() {
  const [tab, setTab] = useState<string>(initialTab);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Planning"
        description="Shape the migration: define the phased roadmap, generate a delivery timeline, browse playbooks, and choose an engagement model."
      />
      <Tabs value={tab} onValueChange={(v) => { setTab(v); syncTabToUrl(v); }} className="space-y-6">
        <TabsList data-testid="tabs-planning">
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
