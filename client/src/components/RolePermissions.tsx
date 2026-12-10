import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Check, ShieldCheck } from "lucide-react";
import type { UserRole } from "@shared/schema";

/**
 * Single client-side source of truth for what each role is allowed to do.
 *
 * HONESTY CONTRACT: every bullet below mirrors what the server actually
 * enforces via `requireAuth` / `requireMinRole` (see docs/api-reference.md
 * for the full role-by-route map). If server-side guards change, update
 * this list in the same task. Roles are monotone (viewer < analyst < admin),
 * so each tier's `adds` builds on everything below it.
 *
 * Note: uploading/retrying conversions currently requires only sign-in
 * (any role). As of Task #291 every governance/analysis-record mutation
 * (validation rules, Section Access, RLS mappings, load scripts, themes,
 * regression tests, data sources, dependencies — create, edit, run, AND
 * delete) requires Analyst and writes a tamper-evident audit row. As of
 * 2026-08-04 the same treatment extends to the project-tracking records
 * served by `server/routes/governance.ts` (ROI tracking, adoption
 * analytics, compliance certifications, risk scores, communications,
 * checklist items, training schedules): create/edit/delete there now
 * require Analyst and write an audit row too. That mirrors the server
 * guards as they are today, not an aspiration.
 */
export const ROLE_PERMISSIONS: {
  role: UserRole;
  label: string;
  summary: string;
  adds: string[];
}[] = [
  {
    role: "viewer",
    label: "Viewer",
    summary: "Every signed-in user starts here.",
    adds: [
      "Browse all dashboards, jobs, conversion reports, and analytics",
      "Download converted Power BI outputs",
      "Upload Qlik files and start or retry conversions",
      "Use planners and calculators (work is saved per user)",
    ],
  },
  {
    role: "analyst",
    label: "Analyst",
    summary: "Everything a Viewer can do, plus hands-on migration work.",
    adds: [
      "Create, edit, and delete data sources and dependencies (audited)",
      "Create, edit, run, and delete governance and analysis records — validation rules, Section Access, RLS mappings, load scripts, themes, regression tests (audited)",
      "Create, edit, and delete project-tracking records — ROI, adoption, compliance certifications, risk scores, communications, checklists, training schedules (audited)",
      "Delete jobs and run bulk retries",
      "Approve or reject conversions",
      "Switch the file storage mode",
      "Run visual-fidelity comparisons and migration operations",
    ],
  },
  {
    role: "admin",
    label: "Admin",
    summary: "Everything an Analyst can do, plus platform administration.",
    adds: [
      "Manage users, roles, and invitation links",
      "View and verify the tamper-evident audit log",
      "Administer the QVD registry and data lineage",
      "Control workers, auto-pilot, and go-live readiness",
      "Change system settings (branding, AD domain, AI credentials, PHI policy, role mapping, metering)",
    ],
  },
];

const ROLE_ORDER: UserRole[] = ["viewer", "analyst", "admin"];

/** Everything a given role can do, including inherited lower-tier permissions. */
export function cumulativePermissionsFor(role: UserRole): string[] {
  const rank = ROLE_ORDER.indexOf(role);
  if (rank === -1) return [];
  return ROLE_PERMISSIONS.slice(0, rank + 1).flatMap((tier) => tier.adds);
}

const ROLE_BADGE_CLASS: Record<UserRole, string> = {
  admin: "bg-destructive/10 text-destructive",
  analyst: "bg-chart-2/10 text-chart-2",
  viewer: "bg-muted text-muted-foreground",
};

/** Compact bullet list of one role's full (cumulative) permissions. */
export function RolePermissionList({ role }: { role: UserRole }) {
  const permissions = cumulativePermissionsFor(role);
  if (permissions.length === 0) return null;
  return (
    <ul className="space-y-1.5" data-testid={`list-role-permissions-${role}`}>
      {permissions.map((permission) => (
        <li key={permission} className="flex items-start gap-2 text-xs leading-snug">
          <Check className="mt-0.5 h-3 w-3 shrink-0 text-chart-1" aria-hidden="true" />
          <span>{permission}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Three-column reference card: what each role can do. Used on the
 * Users & Invitations admin page so role assignment is an informed choice.
 */
export function RolePermissionsMatrix() {
  return (
    <Card data-testid="card-role-permissions">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4" /> Roles &amp; permissions
        </CardTitle>
        <CardDescription>
          Each role includes everything from the roles before it. Permissions
          are enforced on the server for every request — hiding a button is
          never the only protection.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 md:grid-cols-3">
          {ROLE_PERMISSIONS.map((tier, index) => (
            <div
              key={tier.role}
              className="rounded-md border p-4"
              data-testid={`role-permissions-${tier.role}`}
            >
              <div className="mb-1 flex items-center gap-2">
                <Badge variant="secondary" className={`capitalize ${ROLE_BADGE_CLASS[tier.role]}`}>
                  {tier.label}
                </Badge>
              </div>
              <p className="mb-3 text-xs text-muted-foreground">{tier.summary}</p>
              <ul className="space-y-1.5">
                {index > 0 && (
                  <li className="text-xs italic text-muted-foreground">
                    Everything above, plus:
                  </li>
                )}
                {tier.adds.map((permission) => (
                  <li key={permission} className="flex items-start gap-2 text-xs leading-snug">
                    <Check className="mt-0.5 h-3 w-3 shrink-0 text-chart-1" aria-hidden="true" />
                    <span>{permission}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
