# VizShift Documentation

Operator and end-user documentation for running VizShift on-prem.
This set assumes the **Docker Compose on a single Linux VM** target described
in [`/INSTALL.md`](../INSTALL.md). For Kubernetes/OpenShift see
[`./operations.md` §Scaling](./operations.md#scaling-out).

---

## Start here

If you've never seen VizShift before, read in this order:

1. [Automation](./automation.md) — what's fully automated vs. what needs a human (5 min, **read first if you're a stakeholder**)
1a. [Doc honesty policy](./honesty-policy.md) — how to read "Closes Gx", "Conditional close", and other declarative claims in this doc set (2 min, **read first if you're an auditor**)
2. [Architecture](./architecture.md) — how the pieces fit together (15 min)
3. [User guide](./user-guide.md) — what the migration team actually does (10 min)
4. [Conversion engine](./conversion-engine.md) — how Qlik becomes Power BI (20 min)
5. [Pilot walkthrough](./pilot-walkthrough.md) — scripted 15-minute live demo using the built-in sample data loader (**read first if you're presenting**)

That is enough to talk about the system competently. Everything else is
reference material you read when you need it.

---

## How the app works (deep dives)

| Document                                        | What it explains                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| [Automation](./automation.md)                   | What VizShift fully automates, what it flags for review, what humans own end-to-end, realistic per-dashboard timelines |
| [Architecture](./architecture.md)               | Components, request lifecycle, RBAC flow, claim CTE, ownership guard, demo mode |
| [Data model](./data-model.md)                   | Every table (Kysely-typed) — embedded SQLite by default, SQL Server under `DB_PROVIDER=mssql` — what it stores, why it exists |
| [Conversion engine](./conversion-engine.md)     | Job state machine, pattern library, confidence scoring, type + Section Access translation |
| [Translation fidelity](./translation-fidelity.md) | What's measured vs. claimed, visual translator coverage, conversion corpus, AI-suggested DAX, translation report API |
| [Measured fidelity](./measured-fidelity.md)     | Live Qlik-Engine vs Power BI-XMLA measure-value comparator — architecture, operator config, honesty semantics ("Measured" vs "Heuristic estimate") |
| [DAX pattern coverage](./dax-pattern-coverage.md) | Pattern-by-pattern Qlik → DAX translation matrix                     |
| [Lineage](./lineage.md)                         | OpenLineage exporter (Purview / Collibra / Marquez) + QVD lineage discovery & materialization |
| [API reference](./api-reference.md)             | Every HTTP endpoint, organized by domain, with role + body contract    |
| [Audit log integrity](./audit-integrity.md)     | Hash chain math, verification API, WORM anchoring                      |
| [Single Sign-On (OIDC + SAML 2.0)](./sso.md)    | OIDC + SAML deep-dive — Entra ID / ADFS / Okta wiring, Sign-in flow    |
| [Access management](./access-management.md)     | Group-to-role mapping RACI + SOP, ABAC departmental scoping, approval workflow |
| [AI governance](./ai-governance.md)             | OpenAI/Azure provider resolution, PHI policy chokepoint, admin UI      |
| [Glossary](./glossary.md)                       | Qlik / Power BI / VizShift terms in one place                         |

## For platform / SRE teams (run + operate)

| Document                                                | When to read it                                                       |
| ------------------------------------------------------- | --------------------------------------------------------------------- |
| [**Operator handoff**](./operator-handoff.md) | **Start here.** Single consolidated to-do list of everything VizShift cannot do for itself: pre-go-live checklist, first-90-days tasks, recurring duties, deferred items |
| [**Readiness assessment**](./readiness-assessment.md) | Brutally honest enterprise-readiness + conversion-fidelity assessment with gap register and Now/Next/Later roadmap |
| [Installation](../INSTALL.md)                           | First deploy on a new VM                                              |
| [Configuration reference](./configuration.md)           | Every env var, what it does, default, when to change                  |
| [Operations runbook](./operations.md)                   | Daily ops: start/stop, scale, drain, common tasks, observability (Prometheus + Grafana + alerting), per-org metering & quotas |
| [Backup & disaster recovery](./backup-restore.md)       | Nightly backup, weekly automated restore drill, RPO/RTO              |
| [Disaster recovery runbook](./dr-runbook.md)            | Signed quarterly DR exercise, restore steps, sign-off template        |
| [Security hardening](./security.md)                     | TLS, secrets, RBAC, HIPAA-aligned controls, audit log retention       |
| [Encryption](./encryption.md)                           | Application-layer envelope encryption (AES-256-GCM + pluggable KEK provider) |
| [Secrets management](./secrets.md)                      | Pluggable secrets provider (env / Vault / CyberArk), rotation         |
| [Sidecars](./sidecars.md)                               | PBIX postprocess sidecar runbook, visual fidelity sidecar, air-gapped install |
| [Migrations](./migrations.md)                           | Kysely migration runner, schema versioning                            |
| [CI/CD](./ci-cd.md)                                     | Pipeline stages, security scanning, release gates                     |
| [Performance baseline](./performance-baseline.md)       | Measured throughput numbers and how to reproduce them                 |
| [Testing](./testing.md)                                 | How tests are organized, database requirements per provider (embedded SQLite default; SQL Server for the `mssql` suites), parallelism gotchas |
| [Upgrades](./upgrade.md)                                | Patching, schema migrations, rollback                                 |
| [Troubleshooting](./troubleshooting.md)                 | Failure modes and how to diagnose them                                |

## Pilot / proposal

| Document                                                | When to read it                                                       |
| ------------------------------------------------------- | --------------------------------------------------------------------- |
| [Pilot proposal](./pilot-proposal.md) | The full proposal: executive summary, current challenge, proposed solution, suggested pilot, success criteria, deployment/security, governance options, risks, recommended next step. Includes one-pager, 5-slide deck outline, leadership email, and pre-pricing/ownership questions |
| [Pilot brief — migrating on a moving data layer](./pilot-brief-data-layer.md) | Customer-facing brief for pilots whose warehouse is mid-migration: QVD registry re-pointing as rebuild insurance, Fabric Warehouse as a first-class upstream, the Parquet/CSV snapshot escape hatch, translated-or-flagged WHERE filters, and the human-owned data-platform-stability go-live gate |

## For the migration team (end users)

| Document                                                | When to read it                                                       |
| ------------------------------------------------------- | --------------------------------------------------------------------- |
| [User guide](./user-guide.md)                           | First time using VizShift to migrate dashboards                      |

## For engineers (contribute to the codebase)

| Document                                                | When to read it                                                       |
| ------------------------------------------------------- | --------------------------------------------------------------------- |
| [Developer guide](./developer-guide.md)                 | Repo layout, how to add a route, naming conventions, dangerous places |
| [Conversion engine](./conversion-engine.md)             | Before changing the pattern library or `expressionTranslator.ts`      |
| [Data model](./data-model.md)                           | Before changing `shared/schema.ts`                                    |
| [API reference](./api-reference.md)                     | Before adding or removing an endpoint                                 |
| [Architecture decision records](./architecture/)        | One-off ADRs for major technical choices                              |
| [Changelog](./changelog.md)                             | Historical sprint/wave detail                                         |

---

## Documentation conventions

- All shell snippets assume Bash on the host VM, run as a user in the `docker`
  group.
- `<placeholder>` indicates a value the operator must provide.
- `vizshift.<your-domain>` is a stand-in for whatever DNS name your
  organization publishes for the application (e.g. `vizshift.example.internal`).
- Where two paths refer to the same artifact, the doc names the source of
  truth — no value is documented in two places.
