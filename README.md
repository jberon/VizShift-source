# VizShift

Public application source for Qlik-to-Power BI migration tooling.

VizShift provides a browser interface for inspecting Qlik files, converting
supported expressions and load scripts, reviewing conversion reports, and
tracking migration work. Conversion support varies by feature; review the
reported warnings and limitations rather than assuming every output is equivalent.

## Run from source

Use Node.js 22 LTS, npm, and Bash for the source lifecycle scripts.

```bash
npm install --include=dev
npm run dev
```

Open http://localhost:5000. The default local configuration uses SQLite and local
file storage. Keep this development configuration private: a shared or networked
deployment needs explicit authentication, storage, and security configuration.
See [configuration](docs/configuration.md), [security](docs/security.md), and
[installation](INSTALL.md).

```bash
npm run check
npm run build
NODE_ENV=test npx vitest run
NODE_ENV=test npx vitest run --config vitest.config.client.ts
```

Some integration tests require separately configured services or test inputs.
Private inputs and binary fixtures are not included in this public snapshot.
Windows release-evidence tests require a real, configured upgrade baseline;
the public configuration intentionally does not qualify any Windows release.

## Repository contents

- `client/`: React and TypeScript interface.
- `server/`: Express API, conversion services, and storage.
- `shared/`: shared schemas and conversion contracts.
- `migrations/`: application database migrations.
- `scripts/`, `script/`, and `packaging/`: development and packaging tools.
- `docs/`: selected application and operator documentation.

This repository starts from a reviewed snapshot of current source files, **not**
the original workspace's Git history. It excludes credentials, databases,
uploads, generated reports, agent working notes, private build evidence, and
GitHub automation from the separate Windows build repository.

This is a source publication, not a hosted application deployment or a Windows
binary release. It does not automatically stay synchronized with the development
workspace. No build or publishing workflow is enabled here.

## Windows packages

The Windows packaging code is provided for inspection and operator use.
Private upgrade-baseline declarations and release evidence are intentionally
replaced by an explicitly unconfigured declaration so the source can compile
without disclosing them. It fails the release-verification checks by design;
upgrade verification requires your own appropriately retained baseline.
Do not fabricate passing evidence or bypass endpoint security controls.
See [Windows packaging](docs/windows-desktop.md).

## Optional services

AI and external connectors require your own configuration. Enabling them may
send relevant data to those services. No credentials or live integration data
are included. Review [automation limits](docs/automation.md) and
[capability details](CAPABILITY_AUDIT.md) before relying on a conversion.
