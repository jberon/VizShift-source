<h1 align="center">VizShift</h1>

<p align="center">
  <strong>Qlik to Power BI. With the gaps visible.</strong>
</p>

<p align="center">
  Inspect your Qlik assets. Translate supported logic.<br>
  Review the decisions before trusting the result.
</p>

<p align="center">
  <a href="#quick-start"><img src="https://img.shields.io/badge/Node.js-22%20LTS-417E38?logo=node.js&amp;logoColor=white" alt="Node.js 22 LTS"></a>
  <a href="#architecture"><img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript"></a>
  <a href="#architecture"><img src="https://img.shields.io/badge/React-18-149ECA?logo=react&amp;logoColor=white" alt="React 18"></a>
  <a href="#public-source-scope"><img src="https://img.shields.io/badge/Status-Source%20snapshot-0F766E" alt="Status: source snapshot"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-vizshift-does">Capabilities</a> ·
  <a href="#conversion-boundaries">Conversion boundaries</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#contributing">Contributing</a>
</p>

---

Migrating a reporting estate means more than recreating charts. Expressions,
load scripts, dependencies, source connections, and security rules all need
attention—and a generated file is not proof that the original behavior survived.

**VizShift is a self-hosted migration workspace for BI engineers, analysts, and
platform teams moving from Qlik toward Power BI.** It brings inspection,
supported translation, conversion reports, and migration tracking into one
browser-based application.

The goal is practical: **automate supported work and make the remaining work
explicit.** Confidence estimates, warnings, placeholders, and manual-review
items are part of the result, not details to hide.

> [!NOTE]
> This is the **public application-source repository**. Start locally with
> SQLite; configure external services only when needed. It is not a Windows
> binary release, a hosted service, or a guarantee of conversion equivalence.

## What VizShift does

| Area | What you can inspect or produce |
| --- | --- |
| **Qlik inspection** | QVD header metadata, field types, and supported readable Qlik metadata and load-script representations. |
| **Expression translation** | DAX for supported Qlik expressions and Set Analysis patterns, with confidence and review information. |
| **Load-script translation** | Power Query M for supported transformations and source definitions, with unsupported paths identified for review. |
| **Source mapping** | QVD-to-upstream mappings, connection checks, and guidance for resolving missing or ambiguous sources. |
| **Power BI generation** | Generated model/report artifacts and structural checks, alongside a conversion report explaining limitations. |
| **Migration operations** | Job tracking, batch processing, background workers, and configurable watch-folder ingestion. |
| **Governance** | Role-aware workflows, approval handling, and audit-trail functionality for configured shared deployments. |

Optional AI assistance, Microsoft integrations, remote helpers, and external
storage require separate configuration. They are not prerequisites for starting
the local application.

### A reviewable workflow

1. **Inspect** the source and identify its fields, expressions, and dependencies.
2. **Map** upstream data sources; resolve missing or ambiguous bindings.
3. **Convert** supported logic and generate candidate Power BI artifacts.
4. **Review** warnings, placeholders, confidence estimates, and manual rewrites.
5. **Validate** the output in the target environment before accepting the migration.

See the [conversion engine guide](docs/conversion-engine.md) for the pipeline,
confidence model, and manual-review boundaries.

## Quick start

### Prerequisites

- **Node.js 22 LTS** and npm.
- **Git** to clone the repository.
- **Bash** for the lifecycle scripts: a macOS/Linux shell or Git Bash on Windows.

An external database and an AI provider are **not required** for local evaluation.

```bash
git clone https://github.com/jberon/VizShift-source.git
cd VizShift-source

npm ci --include=dev

# Use the embedded database and listen only on this machine.
DB_PROVIDER=sqlite HOST=127.0.0.1 npm run dev
```

Open **<http://127.0.0.1:5000>**.

Development mode uses SQLite and local file storage. Start with a non-sensitive
test file; you do not need to configure cloud credentials to explore the
application.

> [!WARNING]
> **SQLite mode is local single-user mode, not a shared authenticated deployment.**
> Keep the loopback binding above. Do not expose this configuration through a
> public tunnel or network interface. For shared use, follow the SQL Server,
> authentication, and HTTPS configuration in the
> [deployment guidance](docs/configuration.md).

### Your first conversion

1. Open the application and use a small, non-sensitive input supported by the
   parser. Read the [format boundaries](#conversion-boundaries) before uploading
   a native Qlik app binary.
2. Inspect the discovered metadata and any unresolved source mappings.
3. Run the conversion and open its report—not just the generated download.
4. Resolve manual-review items, then verify the candidate output in Power BI
   Desktop with the intended data sources and credentials.

For the interface walkthrough, see the [user guide](docs/user-guide.md).

## Conversion boundaries

Good migration tooling distinguishes **generated**, **structurally checked**,
and **validated against the original system**. Those are different claims.

| Boundary | What it means in practice |
| --- | --- |
| **QVD metadata is not QVD data extraction.** | The in-process parser reads headers, not QVD data rows. An upstream mapping or separately deployed materialization service is needed for real table data; otherwise output can contain disclosed placeholders. |
| **A file extension is not parser support.** | A `.qvf` or `.qvw` extension does not imply native-binary decoding. The in-process parser rejects opaque Qlik app binaries; supported readable representations are a separate case. |
| **Not every expression has a safe automatic translation.** | Advanced Set Analysis and unsupported script semantics can require manual rewriting. Review the report instead of treating a confidence score as proof. |
| **PBIX generation is not Desktop verification.** | Artifacts are generated and structurally validated. The repository's evidence does not establish that generated PBIX files open and refresh correctly in Power BI Desktop. Validate that independently. |
| **Confidence is not measured accuracy.** | Per-conversion coverage and heuristic confidence are not a universal accuracy benchmark. Real measure-value comparisons require configured Qlik and Power BI endpoints and an actual run. |
| **Integration code is not live-environment proof.** | Fabric movement needs customer configuration and a manual source/destination binding step. Recorded stub tests do not prove behavior in a live tenant. |

The [capability audit](CAPABILITY_AUDIT.md) explains the evidence behind these
boundaries. Use it when evaluating a feature rather than assuming that a
configuration option proves end-to-end support.

## Architecture

The application uses **React 18, TypeScript, Vite, and TanStack Query** in the
browser, with an **Express 5** API and a TypeScript conversion pipeline.
**Kysely** supports the embedded SQLite path and the configured SQL Server path.

```mermaid
flowchart LR
    UI["Browser workspace"] <--> API["Express API"]
    API --> Jobs["Conversion jobs / workers"]
    API <--> DB["SQLite: local<br/>SQL Server: configured"]
    Jobs <--> DB
    Jobs --> Output["Conversion reports<br/>Generated artifacts"]
    Jobs -. "when configured" .-> Services["External sources<br/>AI / remote helpers"]
```

### Repository map

```text
client/        React application and UI components
server/        API routes, conversion services, workers, and storage adapters
shared/        Shared types, validation contracts, and domain rules
migrations/    SQLite and SQL Server database migrations
script/        Application build entry point
scripts/       Development, validation, and operator utilities
packaging/     Packaging tooling, including the Windows source
docs/          Product, architecture, security, and operations documentation
```

See [architecture](docs/architecture.md) for request handling, ownership,
workers, and audit behavior; see the [developer guide](docs/developer-guide.md)
before changing those boundaries.

## Development and verification

After installing dependencies:

```bash
# TypeScript checks
npm run check

# Client bundle and server/worker build outputs
npm run build

# A small, focused smoke subset—not the entire test suite
NODE_ENV=test npx vitest run --config vitest.config.ts \
  shared/connectionStatus.test.ts shared/csv.test.ts
```

`npm start` runs the compiled application in production mode. Review
[configuration](docs/configuration.md) and [security](docs/security.md) before
using it for a deployment; it is not a substitute for deployment hardening.

<details>
<summary><strong>Test scope and environment-dependent suites</strong></summary>

The repository contains server, shared, client, and integration tests. The
command above deliberately runs only a small shared-code subset.

- Client suites use `vitest.config.client.ts`; run with `NODE_ENV=test` and
  sharding to limit memory use.
- Integration suites can require separate databases, services, or fixtures.
- Private inputs and binary fixtures are not part of this source snapshot.
- Windows release-evidence checks require a real, configured upgrade baseline.
  The public declaration is intentionally unconfigured and does not qualify a
  release.

Report which suites ran and which requirements were unavailable. A subset
passing is not a full-suite pass, and a skipped integration is not a verified
integration.

</details>

## Configuration and data handling

**Local evaluation and shared deployment are different operating modes.**
Before sharing an instance:

- Follow the configured SQL Server deployment path and enforce authentication.
  Do not enable authentication-bypass or portal-only settings as a shortcut.
- Configure HTTPS, secrets, storage access, backups, and retention for your
  environment.
- Review outbound services before enabling AI, connectors, object storage, or
  remote helpers. Their data flows depend on your configuration.
- Treat uploaded QVD files as potentially sensitive: reading only a header does
  **not** mean the uploaded file contains no data rows.
- Validate generated artifacts with representative, authorized test data before
  using them for operational reporting.

Use [`.env.example`](.env.example) as a configuration reference, not as a
production secrets file. Never commit real credentials or uploaded customer
data. See [security](docs/security.md), [AI governance](docs/ai-governance.md),
and the [operator handoff](docs/operator-handoff.md) for deployment-specific
responsibilities.

## Documentation

| I want to… | Start here |
| --- | --- |
| Understand the application | [User guide](docs/user-guide.md) |
| Understand translation and confidence | [Conversion engine](docs/conversion-engine.md) |
| Evaluate what the code actually proves | [Capability audit](CAPABILITY_AUDIT.md) |
| Configure an installation | [Configuration](docs/configuration.md) |
| Understand security and data handling | [Security](docs/security.md) · [AI governance](docs/ai-governance.md) |
| Change the code or use the API | [Developer guide](docs/developer-guide.md) · [API reference](docs/api-reference.md) |
| Operate and recover an installation | [Operator handoff](docs/operator-handoff.md) · [Backup and restore](docs/backup-restore.md) |
| Inspect Windows packaging | [Windows desktop documentation](docs/windows-desktop.md) |

Browse the [documentation index](docs/README.md) for the full set of guides.
Some operator documentation describes infrastructure or private release inputs
that this public source snapshot intentionally does not include.

## Public source scope

This repository began as a **reviewed snapshot of current application source**,
not an export of the original workspace's Git history.

It excludes live credentials, databases, uploads, generated reports, private
working notes, and private Windows build evidence. It is not automatically
synchronized with the development workspace, and it does not include the
private build repository's GitHub automation.

**Windows packaging:** the source is available for inspection and operator
use, but this repository is not a verified Windows release. Its upgrade-baseline
declaration is deliberately unconfigured so the application can compile without
publishing private evidence. Release-verification checks fail closed until a
real, appropriately retained baseline is configured. Do not fabricate evidence
or bypass endpoint security controls to make a check pass.

## Contributing

Focused bug reports, reproducible cases, and well-scoped pull requests are
welcome.

1. **Start with a specific problem.** Describe the input type, expected result,
   actual result, and any relevant conversion warning.
2. **Use synthetic examples.** Never attach credentials, patient information,
   customer exports, or private build evidence to an issue or pull request.
3. **Keep changes focused.** Preserve existing review flags and fail-closed
   behavior; do not make an unsupported conversion look successful.
4. **Show your verification.** Run the typecheck, build, and tests relevant to
   your change. State any environment-dependent checks you could not run.

[Open an issue](https://github.com/jberon/VizShift-source/issues) or
[submit a pull request](https://github.com/jberon/VizShift-source/pulls).
For a security concern, request a private reporting channel before sharing
sensitive details; do not publish exploit instructions or secrets in an issue.

## License and attribution

[`package.json`](package.json) declares **MIT** license metadata. This snapshot
does not yet include a standalone `LICENSE` file.

Qlik, Power BI, and Microsoft Fabric names belong to their respective owners.
