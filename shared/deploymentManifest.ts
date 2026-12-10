/**
 * Data-source deployment manifest — the handoff a Power BI / gateway admin
 * needs to make a converted report refresh in the customer's tenant:
 * which sources require the on-premises data gateway, the EXACT
 * server/database strings the gateway data source must match, which are
 * cloud (Fabric/Entra — no gateway), and which shared parameters re-point
 * each source per environment.
 *
 * Built ONLY from the persisted ConversionReport (`mFidelity.dataSources`).
 * Shared by the report UI (renders + downloads it client-side) and any
 * server-side consumer — one implementation, no drift.
 *
 * Honesty contract: when a report predates source-identity capture the
 * manifest SAYS so; it never invents servers, databases, or gateway
 * claims, and manual-review sources are listed as unresolved — not as
 * deployable.
 *
 * Verification status (2026-08-20): all wording is doc-verified against
 * learn.microsoft.com (UI path, driver prerequisites, file-credential
 * note, FQDN matching rules). REST credential-type wording (Task #445,
 * 2026-08-21) rests on the same doc basis: the Web connector's credential
 * kinds (Anonymous / Windows / Basic / Web API / Organizational account)
 * and Web.Contents' ApiKeyName option. Field verification — a live
 * publish-and-refresh cycle against a real tenant — is still pending
 * operator access to a Power BI workspace + gateway machine. Update
 * KIND_INFO auth strings and gatewayNote prose here when a live run
 * surfaces any discrepancy.
 */
import type { ConversionReport } from "./schema";

export type GatewayRequirement = "required" | "not_required" | "depends";

export interface ManifestSource {
  displayName: string;
  /** The kind that matters for deployment: registry upstream when bound, else the parsed kind. */
  effectiveKind: string;
  kindLabel: string;
  connector: string;
  server?: string;
  database?: string;
  schema?: string;
  table?: string;
  dsn?: string;
  tnsName?: string;
  /** Oracle Easy Connect service (paired with `server` when no TNS name). */
  serviceName?: string;
  filePath?: string;
  authMode: string;
  gateway: GatewayRequirement;
  gatewayNote: string;
  parameterNames: string[];
  defaultPort?: number;
  registryBound: boolean;
  /** True for manual-review sources — never presented as deployable. */
  unresolved: boolean;
  reason?: string;
}

export interface DeploymentManifest {
  sources: ManifestSource[];
  gatewayNeeded: boolean;
  /** True when a DB-shaped source has neither identity nor parameters (report predates capture). */
  hasLegacyGaps: boolean;
  /** Union of every shared parameter name across sources (sorted). */
  parameterNames: string[];
  privacyNote: string;
  generatedFrom: "mFidelity" | "none";
}

export const PRIVACY_NOTE =
  "If any single query combines data from more than one source (merges, joins, lookups), set a privacy level on each source — otherwise scheduled refresh can fail with Formula.Firewall errors. Set it where the credentials live: on each gateway connection (Manage connections and gateways → the connection → General → Privacy level), and under the semantic model's Data source credentials for cloud sources. Organizational is the usual choice for internal warehouses and file shares.";

export type KindInfo = {
  label: string;
  connector: string;
  gateway: GatewayRequirement;
  auth: string;
  port?: number;
  db?: boolean;
  /**
   * Conventional default schema for the kind (Task #415) — what the guided
   * create form pre-fills until the admin types their own. Only kinds where
   * the engine's M actually defaults this way carry a value.
   */
  defaultSchema?: string;
};

// ─── Task #445: Qlik REST authSchema → Power BI credential choice ────────
//
// Doc basis (learn.microsoft.com, 2026-08): the Web connector's credential
// kinds are Anonymous, Windows, Basic, Web API, and Organizational account.
// NTLM endpoints sign in through the Windows kind; Digest has NO
// Web-connector equivalent; the Web API kind supplies a key as a URL QUERY
// parameter via Web.Contents' ApiKeyName option — a HEADER-borne key cannot
// use it and must be re-created as a header on the query itself.

/** Where credentials are re-entered — one wording source for emitter + manifest. */
const PBI_WEB_CREDENTIAL_DIALOG =
  "Power BI's Data source settings dialog (Desktop: Transform data ▸ Data source settings ▸ Edit Permissions ▸ Edit; after publish: the semantic model's Data source credentials, or the gateway data source of type Web for intranet endpoints)";

/** Compact authSchema → credential-type summary reused across manifest wording. */
export const REST_AUTH_CREDENTIAL_MAPPING_PHRASE =
  "basic → Basic, ntlm/windows → Windows, digest → no Web-connector equivalent, API-key header → re-create the header on the rebuilt query (the Web API credential type only injects query-string keys)";

/**
 * The exact credential move for one Qlik `authSchema` value, phrased to
 * read after "the connection uses <schema> authentication — ". Pass
 * `undefined` when the schema is absent or `anonymous` yet credential
 * material is stored on the connection. Schemes with no Power BI
 * equivalent get honest guidance, never a guess; credential VALUES are
 * never read or named anywhere in this path.
 */
export function restCredentialRecipe(authSchema: string | undefined): string {
  switch (authSchema?.toLowerCase()) {
    case "basic":
      return `pick the Basic credential type in ${PBI_WEB_CREDENTIAL_DIALOG} and re-enter the username/password there`;
    case "ntlm":
      return `pick the Windows credential type in ${PBI_WEB_CREDENTIAL_DIALOG} and re-enter the account there — Power BI signs NTLM endpoints in through Windows credentials`;
    case "windows":
      return `pick the Windows credential type in ${PBI_WEB_CREDENTIAL_DIALOG} and re-enter the account there`;
    case "digest":
      return `Power BI's Web connector offers no Digest credential type (only Anonymous, Windows, Basic, Web API, Organizational account) — if the endpoint also accepts Basic authentication, pick Basic in ${PBI_WEB_CREDENTIAL_DIALOG}; otherwise the feed needs a key/token mode the endpoint supports, or a custom connector`;
    case "anonymous":
    case undefined:
      // Credential material is stored on the connection without a usable
      // scheme name — the Qlik connection object knows which one applies.
      return `open the connection in the Qlik data load editor to see which scheme the stored sign-in uses, then pick the matching credential type in ${PBI_WEB_CREDENTIAL_DIALOG} (Basic for username/password, Windows for domain accounts)`;
    default:
      return `"${authSchema}" has no direct Power BI Web credential equivalent — open ${PBI_WEB_CREDENTIAL_DIALOG} and pick the type matching how the endpoint actually authenticates (Anonymous, Windows, Basic, Web API, or Organizational account)`;
  }
}

/**
 * Task #445 — appended to the unresolved gateway note for REST rows whose
 * manual-review blockers include authentication or custom-header evidence
 * (`rest_authenticated` / `rest_custom_headers`): rebuilding the query is
 * only half the job — the user must also re-enter the credentials the
 * converter never migrated.
 */
export const REST_UNRESOLVED_CREDENTIAL_NOTE = `Authenticated feed: credential/header values were NOT migrated. After rebuilding the query, re-enter them in Power BI — the query's manual-review comments name the exact credential type to pick (${REST_AUTH_CREDENTIAL_MAPPING_PHRASE}) in the Data source settings dialog (Desktop) / Data source credentials (Service), or on the gateway data source for intranet endpoints.`;

const KIND_INFO: Record<string, KindInfo> = {
  sql_server: {
    label: "SQL Server (on-premises)",
    connector: "Sql.Database",
    gateway: "required",
    auth: "Windows or SQL credentials stored on the gateway data source",
    port: 1433,
    db: true,
    defaultSchema: "dbo",
  },
  fabric_warehouse: {
    label: "Microsoft Fabric Warehouse",
    connector: "Sql.Database (workspace SQL endpoint)",
    gateway: "not_required",
    auth: "Microsoft Entra ID — user or service principal; no gateway involved",
    port: 1433,
    db: true,
    defaultSchema: "dbo",
  },
  postgres: {
    label: "PostgreSQL (on-premises)",
    connector: "PostgreSQL.Database",
    gateway: "required",
    auth: "Database credentials stored on the gateway data source. Gateways older than June 2025 also need the Npgsql provider installed on the gateway machine (newer gateways bundle it)",
    port: 5432,
    db: true,
    defaultSchema: "public",
  },
  mysql: {
    label: "MySQL (on-premises)",
    connector: "MySQL.Database",
    gateway: "required",
    auth: "Database credentials stored on the gateway data source. Oracle MySQL Connector/NET must be installed on the gateway machine — refresh fails without it",
    port: 3306,
    db: true,
  },
  oracle: {
    label: "Oracle (on-premises)",
    connector: "Oracle.Database",
    gateway: "required",
    auth: "Database credentials on the gateway data source. Gateways since May 2025 include a built-in Oracle driver; older gateways need the 64-bit Oracle Client for Microsoft Tools (OCMT) installed on the gateway machine",
    port: 1521,
    db: true,
  },
  odbc: {
    label: "ODBC (on-premises)",
    connector: "Odbc.Query",
    gateway: "required",
    auth: "A 64-bit system DSN with the SAME name must exist on the gateway machine (create it in the 64-bit ODBC Administrator), with its own driver + credentials",
    db: true,
  },
  rest: {
    label: "REST / Web API",
    connector: "Web.Contents",
    gateway: "depends",
    auth: `Anonymous endpoints: set the Web source to Anonymous under Data source credentials. Authenticated endpoints: credentials were NOT migrated — re-enter them on the Web data source (or gateway data source for intranet APIs), picking the credential type the Qlik authSchema maps to: ${REST_AUTH_CREDENTIAL_MAPPING_PHRASE}`,
  },
  parquet: {
    label: "Parquet file",
    connector: "Parquet.Document",
    gateway: "depends",
    auth: "For on-prem paths: the Windows account saved on the gateway's File connection needs read access",
  },
  csv: {
    label: "Delimited file",
    connector: "Csv.Document",
    gateway: "depends",
    auth: "For on-prem paths: the Windows account saved on the gateway's File connection needs read access",
  },
  excel: {
    label: "Excel workbook",
    connector: "Excel.Workbook",
    gateway: "depends",
    auth: "For on-prem paths: the Windows account saved on the gateway's File connection needs read access",
  },
  xml: {
    label: "XML file",
    connector: "Xml.Tables",
    gateway: "depends",
    auth: "For on-prem paths: the Windows account saved on the gateway's File connection needs read access",
  },
  qvd: {
    label: "QVD file",
    connector: "Parquet.Document (materialized snapshot) or placeholder",
    gateway: "depends",
    auth: "For on-prem paths: the Windows account saved on the gateway's File connection needs read access",
  },
  sharepoint: {
    label: "SharePoint",
    connector: "SharePoint.Files",
    gateway: "not_required",
    auth: "Organizational account (OAuth) — cloud service, no gateway",
  },
  inline: {
    label: "Inline table",
    connector: "Table.FromRows (data embedded in the report)",
    gateway: "not_required",
    auth: "None — the data ships inside the report",
  },
};

/**
 * Doc-verified per-kind deployment facts (label, connector, gateway
 * requirement, auth/driver prerequisites). Exposed so other evidence
 * surfaces (e.g. the connection-readiness evidence pack) derive their
 * gateway checklists from this ONE wording source instead of restating
 * driver facts that would drift.
 */
export function kindDeploymentInfo(kind: string): KindInfo | undefined {
  return KIND_INFO[kind];
}

// ─── Guided setup prerequisites (Task #415) ──────────────────────────────

/**
 * One thing an admin should have IN HAND before creating a registry entry
 * of this kind, plus who typically provides it. Rendered as the first step
 * of the guided create dialog so nobody discovers a missing service account
 * or gateway machine halfway through the form. Wording lives here — next to
 * KIND_INFO — so the checklist, the deployment manifest, and the IT-ticket
 * text can't drift apart.
 */
export interface SetupPrereq {
  /** What to have ready. */
  have: string;
  /** Who usually grants or knows it. */
  from: string;
}

const FILE_KIND_PREREQS: SetupPrereq[] = [
  {
    have: "UNC path to the file (\\\\server\\share\\…) — mapped drive letters aren't visible to the gateway service",
    from: "file share owner / IT",
  },
  {
    have: "Windows account with read access to that share",
    from: "IT / Active Directory team",
  },
  {
    have: "A machine running the on-premises data gateway (only when the file lives on-prem)",
    from: "Power BI gateway admin",
  },
];

const KIND_SETUP_PREREQS: Record<string, SetupPrereq[]> = {
  sql_server: [
    {
      have: "Server host — plus instance or port when non-default (WH01\\PROD or wh01.corp,1433)",
      from: "DBA / data platform team",
    },
    {
      have: "Database, schema and table (or the exact SQL) the QVD is loaded from",
      from: "DBA or the Qlik app owner",
    },
    {
      have: "Read-only account for refresh and validation (Windows or SQL login)",
      from: "DBA / Active Directory team",
    },
    {
      have: "A machine running the on-premises data gateway that can reach the server",
      from: "Power BI gateway admin / IT",
    },
  ],
  fabric_warehouse: [
    {
      have: "Workspace SQL endpoint (…datawarehouse.fabric.microsoft.com)",
      from: "Fabric workspace admin — Warehouse settings → SQL endpoint",
    },
    { have: "Warehouse (database) name", from: "Fabric workspace admin" },
    {
      have: "Entra app registration — tenant ID, client ID, client secret — if stored validation sign-ins are wanted",
      from: "Microsoft Entra (Azure AD) admin",
    },
    {
      have: "Service principal allowed to use Fabric APIs, with at least Viewer on the workspace",
      from: "Fabric tenant admin",
    },
  ],
  postgres: [
    { have: "Server host — plus port when not 5432", from: "DBA / data platform team" },
    {
      have: "Database, schema and table (or the exact SQL) the QVD is loaded from",
      from: "DBA or the Qlik app owner",
    },
    { have: "Read-only login for refresh and validation", from: "DBA" },
    {
      have: "A machine running the on-premises data gateway that can reach the server",
      from: "Power BI gateway admin / IT",
    },
  ],
  mysql: [
    { have: "Server host — plus port when not 3306", from: "DBA / data platform team" },
    {
      have: "Database and table (or the exact SQL) the QVD is loaded from",
      from: "DBA or the Qlik app owner",
    },
    { have: "Read-only login for refresh and validation", from: "DBA" },
    {
      have: "A machine running the on-premises data gateway that can reach the server (MySQL needs Connector/NET installed there)",
      from: "Power BI gateway admin / IT",
    },
  ],
  oracle: [
    {
      have: "TNS alias (tnsnames.ora) OR host + service name (Easy Connect) — one, not both",
      from: "Oracle DBA",
    },
    {
      have: "Owning schema and table (or the exact SQL) the QVD is loaded from",
      from: "Oracle DBA or the Qlik app owner",
    },
    { have: "Read-only login for refresh and validation", from: "Oracle DBA" },
    {
      have: "A gateway machine where the same TNS name resolves (or the listener is reachable)",
      from: "Power BI gateway admin / IT",
    },
  ],
  odbc: [
    {
      have: "The DSN name the Qlik load used — a 64-bit system DSN with the SAME name must exist on the gateway machine",
      from: "IT / gateway admin",
    },
    {
      have: "The exact SQL to run (ODBC entries are query-based)",
      from: "Qlik app owner",
    },
    {
      have: "Credentials for the DSN's underlying driver",
      from: "owner of the source system",
    },
  ],
  parquet: FILE_KIND_PREREQS,
  csv: FILE_KIND_PREREQS,
  // Task #468 — REST registry kind. Header VALUES are deliberately absent
  // from this checklist: they are re-entered in Power BI's credential
  // store, never written into the registry.
  rest: [
    {
      have: "Endpoint URL the QVD's data is extracted from (http(s), GET)",
      from: "API owner, or the Qlik app's REST connection settings",
    },
    {
      have: "Names of any custom request headers (e.g. X-Api-Key) — values are re-entered in Power BI, never stored in the registry",
      from: "API owner",
    },
    {
      have: "For intranet-only APIs: a machine running the on-premises data gateway that can reach the endpoint",
      from: "Power BI gateway admin / IT",
    },
  ],
};

/** Prerequisite checklist for a registry kind — empty for unknown kinds. */
export function kindSetupPrereqs(kind: string): SetupPrereq[] {
  return KIND_SETUP_PREREQS[kind] ?? [];
}

function classifyFilePath(fp?: string): { gateway: GatewayRequirement; note: string } {
  if (!fp) {
    return {
      gateway: "depends",
      note: "No file path captured — confirm where this file lives before publishing.",
    };
  }
  if (/^https?:\/\//i.test(fp)) {
    return {
      gateway: "not_required",
      note: "Web-hosted file — refreshes from the cloud, no gateway needed. After publish, set its credentials (usually Anonymous) under the semantic model's Data source credentials so the first refresh isn't blocked on a credential prompt.",
    };
  }
  if (/^lib:\/\//i.test(fp)) {
    return {
      gateway: "depends",
      note: "Qlik library path — resolve the lib:// mount to the real UNC/local path first. If it lands on an on-prem share, add a gateway connection of type File for that path — the Windows account saved on it needs read access.",
    };
  }
  return {
    gateway: "required",
    note: "On-prem file path — add a gateway connection of type File for this EXACT path; the Windows account whose credentials you save on it needs read access. Use a UNC path (\\\\server\\share\\…) — mapped drive letters aren't visible to the gateway service.",
  };
}

const GATEWAY_ORDER: Record<GatewayRequirement, number> = {
  required: 0,
  depends: 1,
  not_required: 2,
};

export function buildDeploymentManifest(
  report: ConversionReport | null | undefined,
): DeploymentManifest {
  const raw = report?.mFidelity?.dataSources ?? [];
  const sources: ManifestSource[] = raw.map((d) => {
    const effectiveKind = d.upstreamKind ?? d.kind;
    const info: KindInfo = KIND_INFO[effectiveKind] ?? {
      label: effectiveKind,
      connector: "—",
      gateway: "depends",
      auth: "Unknown source kind — verify manually before publishing",
    };
    const parameterNames = d.parameterNames ?? [];
    const base: ManifestSource = {
      displayName: d.name,
      effectiveKind,
      kindLabel: info.label,
      connector: info.connector,
      server: d.server,
      database: d.database,
      schema: d.schema,
      table: d.sourceTable,
      dsn: d.dsn,
      tnsName: d.tnsName,
      serviceName: d.serviceName,
      filePath: d.filePath,
      authMode: info.auth,
      gateway: info.gateway,
      gatewayNote: "",
      parameterNames,
      defaultPort: info.port,
      registryBound: d.registryBound === true,
      unresolved: d.requiresManualCompletion === true,
      reason: d.reason,
    };

    if (base.unresolved) {
      base.gateway = "depends";
      base.gatewayNote =
        "Unresolved — this table still needs manual completion in Power BI before it has a deployable source. Finish the manual step (see the Finish-in-Power-BI checklist), then re-run this manifest.";
      // Task #445 — authenticated REST feeds: finishing the rebuild is not
      // enough, the credentials the converter never migrated must also be
      // re-entered. Gated on blocker evidence so anonymous REST rows (e.g.
      // pagination-only) don't get a phantom credential step.
      if (
        effectiveKind === "rest" &&
        /rest_authenticated|rest_custom_headers/.test(base.reason ?? "")
      ) {
        base.gatewayNote += ` ${REST_UNRESOLVED_CREDENTIAL_NOTE}`;
      }
      return base;
    }

    if (effectiveKind === "fabric_warehouse") {
      base.gatewayNote = base.server
        ? `Cloud endpoint — no gateway. Refresh signs in with Microsoft Entra ID against ${plain(base.server)}. Grant the refreshing identity (user or service principal) access to the warehouse${base.database ? ` "${plain(base.database)}"` : ""} in the Fabric workspace.`
        : "Cloud endpoint — no gateway. Refresh signs in with Microsoft Entra ID; grant the refreshing identity access to the warehouse in the Fabric workspace.";
      return base;
    }

    if (effectiveKind === "rest") {
      // Task #440 — REST/Web API. Gateway depends on where the endpoint is
      // reachable from: public internet → no gateway; intranet-only → the
      // gateway host must reach it and the source is added as type Web.
      base.gatewayNote = base.filePath
        ? `Web API endpoint ${plain(base.filePath)}. If it is reachable from the public internet, no gateway is needed — set the Web source's credentials in the Power BI service (Anonymous for public endpoints). If it is intranet-only, add a gateway data source of type Web with this exact URL and store the credentials there.`
        : "Web API — the endpoint URL was not visible in the Qlik script (it lives in the Qlik connection object). Copy it from the Qlik data load editor, then: public endpoint → configure Web source credentials in the Power BI service; intranet endpoint → gateway data source of type Web with that exact URL.";
      return base;
    }

    if (info.db) {
      if (base.server && base.database) {
        base.gatewayNote = `Create a gateway data source of type ${info.label.replace(/ \(on-premises\)/, "")} with server "${plain(base.server)}" and database "${plain(base.database)}" — Power BI links the semantic model to the gateway by matching these strings EXACTLY as written (case-insensitive, but FQDN vs IP vs SERVER\\INSTANCE and any port suffix must match what the queries use). Firewall: the gateway host must reach ${plain(base.server)}${info.port ? ` on TCP ${info.port}` : ""}.`;
      } else if (effectiveKind === "odbc" && base.dsn) {
        base.gatewayNote = `Create a 64-bit system DSN named "${plain(base.dsn)}" on the gateway machine (same name, correct driver, 64-bit ODBC Administrator), then add a gateway data source of type ODBC whose connection string is exactly "dsn=${plain(base.dsn)}" — it must match the connection string in the queries.`;
      } else if (effectiveKind === "oracle" && (base.tnsName || base.server)) {
        base.gatewayNote = base.tnsName
          ? `Gateway data source of type Oracle with server "${plain(base.tnsName)}" — the string must match the queries EXACTLY, and the same TNS name must resolve on the gateway machine (tnsnames.ora or EZConnect).`
          : `Gateway data source of type Oracle with server "${plain(base.server ?? "")}${base.serviceName ? `/${plain(base.serviceName)}` : ""}" — the string must match the queries EXACTLY (Easy Connect — no tnsnames.ora entry needed). The gateway host must reach ${plain(base.server ?? "")} on the Oracle listener port (default 1521).`;
      } else if (parameterNames.length > 0) {
        base.gatewayNote = `Server/database live in the shared report parameters ${parameterNames.map((p) => plain(p)).join(", ")} — the gateway data source must match the values those parameters hold at publish time (see Manage Parameters in Power BI Desktop).`;
      } else {
        base.gatewayNote =
          "This report predates source-identity capture — the exact server/database strings weren't recorded. Re-run the conversion to populate them, or read the values from the query's M in Power BI Desktop.";
      }
      return base;
    }

    // File-shaped kinds (incl. sharepoint/inline which override below).
    if (info.gateway === "not_required") {
      base.gatewayNote =
        effectiveKind === "sharepoint"
          ? "Cloud service — no gateway. Refresh authenticates with an organizational account."
          : "No gateway needed.";
      return base;
    }
    const cls = classifyFilePath(base.filePath);
    base.gateway = cls.gateway;
    base.gatewayNote =
      d.kind === "qvd" && !base.registryBound
        ? `${cls.note} Note: materialized QVD snapshots are workstation-local — re-materialize on a shared path or bind the QVD to a real upstream in the QVD Source Registry before scheduling refresh.`
        : cls.note;
    return base;
  });

  sources.sort((a, b) => {
    if (a.unresolved !== b.unresolved) return a.unresolved ? 1 : -1;
    const g = GATEWAY_ORDER[a.gateway] - GATEWAY_ORDER[b.gateway];
    if (g !== 0) return g;
    return a.displayName.localeCompare(b.displayName);
  });

  const hasLegacyGaps = sources.some(
    (s) =>
      !s.unresolved &&
      s.effectiveKind !== "fabric_warehouse" &&
      (KIND_INFO[s.effectiveKind]?.db ?? false) &&
      !s.server &&
      !s.dsn &&
      !s.tnsName &&
      s.parameterNames.length === 0,
  );

  return {
    sources,
    gatewayNeeded: sources.some((s) => !s.unresolved && s.gateway === "required"),
    hasLegacyGaps,
    parameterNames: Array.from(new Set(sources.flatMap((s) => s.parameterNames))).sort(),
    privacyNote: PRIVACY_NOTE,
    generatedFrom: report?.mFidelity ? "mFidelity" : "none",
  };
}

/**
 * Wrap a captured value in an inline Markdown code span, neutralizing any
 * character that could break out of it and inject block-level Markdown.
 * New/edited registry entries are already constrained at the API boundary
 * (qvdUpstreamConfigSchema), but a manifest can be built from mFidelity data
 * captured before that constraint existed, so the renderer stays defensive:
 * a stray backtick or newline in a legacy value must never turn a checklist
 * line into an injected heading, link, or bogus "run this command" step.
 */
function code(value: string): string {
  const safe = value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/`/g, "'")
    .trim();
  return `\`${safe}\``;
}

/**
 * Strip control characters and backticks from a value interpolated into
 * Markdown prose (gateway notes). Same defensive intent as `code()` for the
 * legacy-data path — a newline here would split a bullet into an injected
 * block.
 */
function plain(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F`]/g, " ").trim();
}

function sourceLines(s: ManifestSource, index: number): string[] {
  const lines: string[] = [`### ${index}. ${plain(s.displayName)} — ${s.kindLabel}`, ""];
  lines.push(`- Connector: ${s.connector}`);
  if (s.server) lines.push(`- Server / endpoint: ${code(s.server)}`);
  if (s.database) lines.push(`- Database / warehouse: ${code(s.database)}`);
  if (s.schema || s.table) {
    lines.push(
      `- Object: ${code([s.schema, s.table].filter(Boolean).join("."))}`,
    );
  }
  if (s.dsn) lines.push(`- DSN: ${code(s.dsn)}`);
  if (s.tnsName) lines.push(`- TNS name: ${code(s.tnsName)}`);
  if (s.serviceName) lines.push(`- Oracle service (Easy Connect): ${code(s.serviceName)}`);
  if (s.filePath) lines.push(`- File path: ${code(s.filePath)}`);
  lines.push(`- Authentication: ${s.authMode}`);
  if (s.parameterNames.length > 0) {
    lines.push(`- Shared parameters (re-point per environment): ${s.parameterNames.map((p) => code(p)).join(", ")}`);
  }
  if (s.registryBound) {
    lines.push(`- Bound via the QVD Source Registry (validated by registry probes)`);
  }
  lines.push(`- ${s.gatewayNote}`);
  if (s.unresolved && s.reason) lines.push(`- Engine flag: ${code(s.reason)}`);
  lines.push("");
  return lines;
}

export function renderDeploymentManifestMarkdown(
  manifest: DeploymentManifest,
  opts: { jobName: string; generatedAt?: Date },
): string {
  const when = (opts.generatedAt ?? new Date()).toISOString().slice(0, 10);
  const out: string[] = [
    `# Data source deployment checklist — ${plain(opts.jobName)}`,
    "",
    `Generated by VizShift on ${when}. Derived only from the conversion engine's recorded source bindings — nothing below is inferred beyond what the conversion actually captured.`,
    "",
  ];

  if (manifest.generatedFrom === "none" || manifest.sources.length === 0) {
    out.push(
      "This conversion report contains no analyzed data sources (it may predate load-script fidelity analysis, or the job had no load script). Re-run the conversion to populate this checklist.",
      "",
    );
    return out.join("\n");
  }

  const gateway = manifest.sources.filter((s) => !s.unresolved && s.gateway === "required");
  const depends = manifest.sources.filter((s) => !s.unresolved && s.gateway === "depends");
  const cloud = manifest.sources.filter((s) => !s.unresolved && s.gateway === "not_required");
  const unresolved = manifest.sources.filter((s) => s.unresolved);

  out.push("## Summary", "");
  out.push(`- Data sources: ${manifest.sources.length}`);
  out.push(
    `- On-premises data gateway: ${manifest.gatewayNeeded ? "**REQUIRED** — at least one source is on-prem" : "not required by any captured source"}`,
  );
  if (manifest.parameterNames.length > 0) {
    out.push(
      `- Shared parameters: ${manifest.parameterNames.map((p) => code(p)).join(", ")} — edit these (Transform data → Manage Parameters in Desktop, or the semantic model's Settings → Parameters after publish) to re-point environments without touching any query.`,
    );
  }
  out.push("");

  if (gateway.length > 0) {
    out.push("## Sources that need the on-premises data gateway", "");
    out.push(
      "Before first refresh: install a standard-mode gateway on a machine that can reach these servers and sign it into the tenant. Then add each source below as a connection on that gateway (Power BI service → Settings ⚙ → Manage connections and gateways → New → On-premises) — every on-prem source needs its own matching entry. Finally, in the published semantic model's Settings → Gateway and cloud connections, map each source to those connections.",
      "",
    );
    gateway.forEach((s, i) => out.push(...sourceLines(s, i + 1)));
  }

  if (cloud.length > 0) {
    out.push("## Cloud sources (no gateway)", "");
    cloud.forEach((s, i) => out.push(...sourceLines(s, i + 1)));
  }

  if (depends.length > 0) {
    out.push("## Sources to confirm", "");
    depends.forEach((s, i) => out.push(...sourceLines(s, i + 1)));
  }

  if (unresolved.length > 0) {
    out.push("## Unresolved sources (finish in Power BI first)", "");
    unresolved.forEach((s, i) => out.push(...sourceLines(s, i + 1)));
  }

  out.push("## Privacy levels", "", manifest.privacyNote, "");

  if (manifest.hasLegacyGaps) {
    out.push(
      "> ⚠ Some database sources above were captured before VizShift recorded exact server/database identity. Re-run those conversions to fill the gaps — do not guess connection strings.",
      "",
    );
  }

  return out.join("\n");
}

// ─── "Copy for IT ticket" text (Task #415) ───────────────────────────────

export interface ConnectionTicketInput {
  kind: string;
  filenamePattern?: string;
  server?: string;
  database?: string;
  schema?: string;
  table?: string;
  query?: string;
  dsn?: string;
  tnsName?: string;
  serviceName?: string;
  filePath?: string;
}

const TICKET_MISSING = "(not set on the registry entry — fill in before sending)";

/**
 * Plain-text request an admin pastes into an IT/helpdesk ticket to get the
 * upstream behind a registry entry provisioned for Power BI refresh: the
 * gateway/driver to install, the gateway data-source strings (with the
 * EXACT-match rule), the port to open, and the read-only account to create.
 * Built from KIND_INFO so the wording can't drift from the deployment
 * manifest, and every interpolated value passes through plain() — a stray
 * newline or backtick in a legacy config value must never inject extra
 * ticket lines. Facts we don't have are stated as missing, never guessed.
 */
export function renderConnectionTicketText(input: ConnectionTicketInput): string {
  const info = KIND_INFO[input.kind];
  const label = info?.label ?? input.kind;
  const server = input.server && input.server.trim() ? plain(input.server) : "";
  const database = input.database && input.database.trim() ? plain(input.database) : "";
  const objectName = [input.schema, input.table]
    .filter((v) => v && v.trim())
    .map((v) => plain(v as string))
    .join(".");

  const head: string[] = [
    "Subject: Data source access for Power BI scheduled refresh",
    "",
    `Source type: ${plain(label)}`,
  ];
  if (input.filenamePattern && input.filenamePattern.trim()) {
    head.push(`Replaces Qlik QVD: ${plain(input.filenamePattern)}`);
  }

  const target: string[] = [];
  const steps: string[] = [];
  const kind = input.kind;

  if (kind === "sql_server" || kind === "postgres" || kind === "mysql") {
    const typeName = label.replace(/ \(on-premises\)/, "");
    target.push(`Server: ${server || TICKET_MISSING}`);
    target.push(`Database: ${database || TICKET_MISSING}`);
    if (objectName) target.push(`Object: ${objectName}`);
    else if (input.query && input.query.trim())
      target.push("Extract: SQL query (text available on request)");
    target.push(`Port: TCP ${info?.port} unless the server string above carries its own`);
    steps.push(
      `On-premises data gateway (standard mode) on a machine that can reach ${server || "the server"} on TCP ${info?.port}.`,
    );
    steps.push(
      `Gateway data source of type ${typeName} with server "${server || TICKET_MISSING}" and database "${database || TICKET_MISSING}". Power BI matches these strings EXACTLY as written — FQDN vs IP vs SERVER\\INSTANCE and any port suffix must match the published queries.`,
    );
    steps.push(`Credentials on that data source: ${info?.auth}. A read-only account is enough.`);
    steps.push(
      "The same read-only login shared with the migration team for nightly connection validation.",
    );
  } else if (kind === "fabric_warehouse") {
    target.push(`Workspace SQL endpoint: ${server || TICKET_MISSING}`);
    target.push(`Warehouse: ${database || TICKET_MISSING}`);
    if (objectName) target.push(`Object: ${objectName}`);
    target.push("Port: outbound TCP 1433 to *.datawarehouse.fabric.microsoft.com (TDS)");
    steps.push(
      "No on-premises data gateway — cloud endpoint; refresh signs in with Microsoft Entra ID.",
    );
    steps.push(
      `Grant the refreshing identity access to the warehouse${database ? ` "${database}"` : ""} (workspace Viewer or item permissions).`,
    );
    steps.push(
      'For unattended validation: an Entra app registration (tenant ID + client ID + client secret), the Fabric tenant setting "Service principals can use Fabric APIs" enabled for it, and the same workspace access.',
    );
  } else if (kind === "oracle") {
    const tns = input.tnsName && input.tnsName.trim() ? plain(input.tnsName) : "";
    const service = input.serviceName && input.serviceName.trim() ? plain(input.serviceName) : "";
    if (tns) {
      target.push(`TNS name: ${tns}`);
    } else {
      target.push(`Server: ${server || TICKET_MISSING}`);
      target.push(`Service name: ${service || TICKET_MISSING}`);
    }
    if (objectName) target.push(`Object: ${objectName}`);
    target.push("Port: Oracle listener, TCP 1521 by default");
    steps.push("On-premises data gateway on a machine that can reach the database listener.");
    if (tns) {
      steps.push(
        `The SAME TNS name ("${tns}") must resolve on the gateway machine (tnsnames.ora or EZConnect) — the gateway data source of type Oracle uses it as the server string, matched EXACTLY.`,
      );
    } else {
      steps.push(
        `Gateway data source of type Oracle with server "${server || TICKET_MISSING}${service ? `/${service}` : ""}" (Easy Connect), matched EXACTLY as written.`,
      );
    }
    steps.push(`Credentials on that data source: ${info?.auth}.`);
    steps.push(
      "The same read-only login shared with the migration team for nightly connection validation.",
    );
  } else if (kind === "odbc") {
    const dsn = input.dsn && input.dsn.trim() ? plain(input.dsn) : "";
    target.push(`DSN: ${dsn || TICKET_MISSING}`);
    target.push("Extract: SQL query run through the DSN's driver");
    steps.push("On-premises data gateway on a machine that can reach the ODBC source.");
    steps.push(
      `A 64-bit system DSN named "${dsn || TICKET_MISSING}" created on the gateway machine (64-bit ODBC Administrator, same driver the Qlik server used).`,
    );
    steps.push(
      `Gateway data source of type ODBC whose connection string is exactly "dsn=${dsn || "<name>"}".`,
    );
    steps.push(`Credentials: ${info?.auth}.`);
  } else if (kind === "parquet" || kind === "csv") {
    const fp = input.filePath && input.filePath.trim() ? plain(input.filePath) : "";
    target.push(`File path: ${fp || TICKET_MISSING}`);
    const cls = classifyFilePath(input.filePath && input.filePath.trim() ? input.filePath : undefined);
    steps.push(cls.note);
    if (cls.gateway !== "not_required") {
      steps.push(
        `Read access for the Windows account saved on the gateway's File connection${fp ? ` to ${fp}` : ""}.`,
      );
    }
  } else {
    target.push(`Details: ${TICKET_MISSING}`);
    steps.push(
      "Confirm connector and credentials with the source owner — this kind has no scripted checklist yet.",
    );
  }

  return [
    ...head,
    "",
    "Connection target",
    ...target.map((t) => `- ${t}`),
    "",
    "What we need set up",
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    "",
    "Context: we are migrating Qlik dashboards to Power BI; this source feeds a migrated report's scheduled refresh.",
  ].join("\n");
}
