# Windows desktop package

This page describes the Windows distribution, not a published hosted release.
A real 1.0.0 → 1.0.1 historical upgrade passed on Windows; a separate Windows
run recorded clean dependency audits. Those receipts belong to their exact
tested ZIPs, not to a combined or later build. Every candidate must pass both
the current security-audit and historical-upgrade checks before it can be
offered as verified. Historical retention hashes alone never establish that a
backup can be restored; current verification additionally requires an
independent plain and encrypted `backupRestore` check for that same candidate
ZIP. The advisory-sidecar changes described here do not themselves constitute
a new Windows build or smoke run.
## Supported shape

The package is a self-contained, unsigned ZIP for **Windows 10 or Windows 11,
x64**. Other Windows architectures and older Windows versions are not
supported. It contains:

- a native `VizShift.exe` launcher;
- the pinned, officially maintained Node.js **22.23.2** runtime;
- locked production dependencies compiled on Windows for that runtime.

The launcher starts the child server on loopback (`127.0.0.1:5000`) and opens a
browser only after the app's ready identity and workspace checks pass. It does
not require Node, npm, Bash, PowerShell, or a setup command on first launch.
Closing the launcher requests a safe server shutdown and waits for its own
conversion worker to exit. If a conversion cannot finish within the shutdown
wait, the launcher retains the workspace and explains that you should wait and
choose Quit again. Do not move, copy, or restore the workspace while shutdown
is incomplete. The launcher does not forcibly kill an unrelated process using
port 5000.

The package is unsigned. SmartScreen, endpoint protection, or enterprise
execution policy may block it. Contact IT for an approved handling decision;
do not bypass or weaken OS policy.

## Availability and download gating

The primary Windows download is intentionally conditional. It is enabled only
when the local portal has the matching `releases/windows/manifest.json`, named
ZIP, and `dependency-inventory.json`, and those files pass the manifest hash,
`win32`/x64 platform, actual Windows verification checks, and fresh public
advisory recheck. Manifest schema 2 requires a passed `historicalUpgrade`
record with exact retained baseline and candidate provenance and candidate
ZIP hash, plus passed plain and encrypted `backupRestore` cases for that same
candidate. The manifest's `securityAudit` binding must identify this exact
candidate ZIP, its extracted package lock and inventory hash; old manifests
without this binding are withheld, not silently upgraded from a build receipt
or the current workspace. Missing, malformed, hash-mismatched, stale, affected, or
unverified artifacts leave the Windows UI disabled. The download-info endpoint
reports whether the currently installed artifact qualifies; a previous
successful build does not qualify a new candidate. The source download remains
`/api/download/source` for developers and IT; a source ZIP is not a one-click
desktop installer.

## Operator build and verification

Run only on a **disposable Windows GitHub Actions runner** (`GITHUB_ACTIONS=true`
and `RUNNER_TEMP` required), never against a customer database or workstation.
The checked-in manual `.github/workflows/windows-package.yml` and source
snapshot Windows workflow fetch the baseline, build the current package, run
smoke checks, and export allowlisted evidence. To run the equivalent commands
in that Actions environment, with read-only repository Contents access via
`GH_TOKEN` (the workflows use `github.token`):

```powershell
$baseline = Join-Path $env:RUNNER_TEMP ("vizshift-baseline-" + [guid]::NewGuid())
pwsh -File .\packaging\windows\fetch-baseline.ps1 -Output $baseline
pwsh -File .\packaging\windows\package.ps1
pwsh -File .\packaging\windows\smoke.ps1 -BaselineDirectory $baseline
```

The build script downloads and checks the pinned Node archive, installs
dependencies with scripts disabled, compiles the production bundle and launcher,
and writes the ZIP plus `manifest.json`.

Packaging also runs separate, fresh npm dependency audits with development
dependencies explicitly included and then with development dependencies
omitted from the installed production tree. Either an audit error or any known
vulnerability (including low severity) blocks the package. The private
`audit-full.json`, `audit-production.json`, their stderr files,
`security-audit.json`, and `dependency-inventory.json` are retained alongside
the package, not inside it. The bounded inventory sidecar records every exact
package/version from the complete v3 lock (including dev and optional) and
the actual candidate's Windows-installed runtime package manifests; it is
hashed into the private attestation and checked against the extracted
candidate, **not** the older baseline with different dependencies.
The attestation binds both report hashes to the lockfile hash, installed
production dependency versions, pinned Node runtime, source revision, and
audit completion time.

The [2026-09-25 audit receipt](windows-security-audit-2026-09-25.md) records the
dependency refresh, test scope, private Windows run, and exact replacement hash.

The build script prints `Verification is NOT RUN`; that is expected, not
evidence of support. Baseline retrieval must fail closed if its private
archive is inaccessible: do not substitute “latest,” an Actions artifact,
or a rebuilt ZIP.

The smoke run exercises the bundled native SQLite binding and runtime
identity, port-conflict refusal, interrupted startup, first/repeated launch,
real sample conversion, the browser's first-conversion and Qlik-upload flows,
local storage round-trip, offline carry-over, and ZIP hash stability. Its
upgrade phase starts the **actual retained 1.0.0 package**, seeds synthetic
conversions and a browser Qlik upload, sets nondefault encrypted retention,
schedule, and naming settings, and creates an online SQLite backup. After a
graceful stop of its server and worker, it opens the same workspace with the
candidate; an offline read-only comparison after candidate shutdown checks
committed job/report and user identities, settings, stored-object and backup
hashes, and browser resume. This retention check is not restoration: after the
upgrade shuts down, the harness restores the baseline-created online SQLite
backup twice, into separately minted disposable workspaces, using the
supported restore path. The plain case uses the original backup. For the
encrypted case the newer candidate's canonical helper wraps those *same*
baseline backup bytes with a random runner-only key; this does not claim the
historical binary created an encrypted backup. Each restored workspace is
opened with the candidate, checked through the conversion-report and settings
APIs (including values decrypted with the backed-up `session-secret`), and
checked for the original object's download hash. Offline state/schema
comparison and integrity checks follow shutdown. Object files come from a
separately frozen baseline storage snapshot, **not** from the SQLite backup.
The candidate must be genuinely newer and have a
different revision and ZIP; metadata-only changes to otherwise identical
executable binaries do not qualify. The embedded `release.json` files remain
unchanged. Browser verification uses installed Edge or Chrome on the Windows
runner. The run writes:

- `releases/windows/verification.json` — detailed run evidence;
- `releases/windows/browser-fresh.json` and `browser-resume.json` — real
  browser journey results, with screenshots in `browser-screenshots/`;
- `releases/windows/manifest.json` — updated only to `status: "passed"` after
  all checks pass.

The mandatory `securityAudit` check verifies the separate audit evidence
against the newer candidate's actual extracted lockfile, runtime and installed
dependencies and its matching inventory sidecar before either package is
launched. A successful smoke run adds the manifest's `securityAudit` binding
only after all checks pass. The immutable historical baseline is not rewritten
or credited with the candidate's clean audit.
A successful launch or conversion is not a clean dependency audit. Zero
findings means none reported by npm at that audit time, not a security
certification or a guarantee against future advisories.

The build-time npm receipts do **not** automatically promote the artifact for
download. An initial live advisory refresh is required after installation.
CI's final release validator checks the immutable Windows build evidence and
its matching inventory, not download eligibility. A successful build therefore
does not need or generate a post-install advisory receipt, and leaves the
Windows verification intact while downloads wait for their first live check.
The existing `DEP_AUDIT` scheduler rechecks once daily (after an initial
five-minute delay), with a 48-hour freshness limit and a 15-minute minimum
attempt interval. It queries the public npm advisory endpoint for both the
complete locked inventory and Windows-installed runtime inventory of the
candidate, not the older baseline or the server's current workspace
dependencies. A Local Setup administrator can request a refresh with
`POST /api/download/windows/security-audit`; the request uses the same attempt
floor. Concurrent requests in the API process share one check; each check
makes at most two requests with a single 30-second deadline and bounded
response sizes. Only package names and exact versions are sent to
`https://registry.npmjs.org/-/npm/v1/security/advisories/bulk`, without
registry credentials, source files, or application data. No dependency
installation or package scripts run during a recheck.
Any severity (including info and low), registry outage, missing evidence, or
stale result withholds the ZIP. Refreshing does not install fixes, rebuild,
publish, or change the package's unsigned status.

The portal writes the latest identity-bound result atomically to
`releases/windows/dependency-advisory-check.json`; this directory must permit
the portal to write that result and its bounded
`dependency-advisory-attempts/` journal. Each started check first creates an
immutable, synced attempt marker for the exact ZIP/lock/inventory identity,
then writes its incomplete receipt before contacting the registry. A result
qualifies only when it matches the latest marker. Thus receipt-write failures,
crashes, outages, server restarts, and another server process cannot reuse a
superseded clean result. Missing, legacy, or invalid receipt/journal evidence
fails closed; a fresh check is required, never a hand-written upgrade.

If storage cannot create the initial marker at all, the request is explicitly
refused **before a recheck starts** and before contacting npm. This is not a
new registry verdict: any existing genuinely fresh result keeps its original
expiry. If a marker was created before an initialization error, it remains
and withholds downloads. Restore storage permissions/capacity, then request a
fresh check; never delete markers to recover an old clean result.

The immutable ZIP, manifest and build inventory are never rewritten by a recheck.
`DEP_AUDIT_SCHEDULER=off` disables scheduled checks but does not extend
freshness; an administrator must refresh before the 48-hour limit to keep
downloads enabled.

This is a deliberate **withhold-new-downloads** policy, not a recall or a
notification to people who already have a copy. npm advisory checks cover the
recorded npm packages, not the bundled Node executable, Windows itself, or
every application vulnerability.

Browser cookies and storage state stay in the temporary test workspace and
are never part of the release or uploaded evidence; database and session
secrets are not uploaded either. Private restore fixtures, receipts, restored
databases and encryption keys remain under `RUNNER_TEMP` and are never
uploaded; public manifest/verification records contain only bounded pass
flags, counts, timestamps and artifact digests, not private records, paths or
keys. Packaging also rejects
workspace-only dependency URLs before installation; portable lockfile
corrections must preserve the approved package versions and integrity hashes.

The upgrade comparison inventories actual pending SQL migration files against
the baseline ledger, rejecting drift, orphan entries, and backdated migrations.
The candidate boots through the ordinary migration gates; smoke neither
fabricates SQL nor deletes ledger rows or bypasses recovery checks. With no
pending migrations, evidence explicitly records
`not_tested_no_pending_changes` and `historicalSchemaMigrationTested: false`.
That result **does not prove historical schema migration compatibility**.

The required `ownedWorkerExit` check pins the actual Windows worker and
launcher process handles and verifies that the worker's recorded exit time is
no later than the launcher's. Focused backend tests separately exercise an
active worker, incomplete drain, and retry. The Windows check does not claim
that a long real conversion was interrupted during that particular run.

Evidence means that this particular ZIP passed those automated checks on the
actual Windows runner. It does not certify code signing, SmartScreen
reputation, every customer endpoint-control policy, arbitrary third-party
connectors, or production migration outcomes. The manual workflow
`.github/workflows/windows-package.yml` runs the same package and smoke
scripts on `windows-2022`; it is a build/evidence workflow, not publishing.
The historical 1.0.0 → 1.0.1 upgrade passed in
[Windows run 36143638668](https://github.com/jberon/VizShift/actions/runs/36143638668).
This is a result for that exact package, not a guarantee for later builds.
## Distribution procedure

Before sending a package to IT, confirm all of the following:

1. The machine was Windows x64 and the smoke command completed successfully.
2. `verification.json` has `status: "passed"` and a completed timestamp.
3. `manifest.json` has `verification.status: "passed"`, `platform: "win32"`,
    `arch: "x64"`, schema 2 historical-upgrade and independent backup-restore
    evidence for the exact retained baseline and this candidate, and a SHA-256
    matching the ZIP.
4. The ZIP filename, version, revision, size, and hash in the manifest are
   recorded with the evidence. Do not edit the ZIP after verification.
5. Both npm reports have zero findings and the matching `security-audit.json`
   is retained with the evidence. `verification.json` includes `securityAudit`
   and binds the attestation hash and package-lock hash to this ZIP. Copy the
   **exact ZIP, manifest, and dependency-inventory.json together** through the
   approved channel; retain private raw audit reports and receipts separately.
   Do not substitute a workspace-generated inventory or an older sidecar.
6. After installation, run the initial live registry refresh as a Local Setup
   administrator. Until it succeeds cleanly for both inventories, downloads
   remain withheld; keep the later daily refresh enabled.
7. The unsigned status is disclosed to IT. There is no publishing step in
   this workflow.

If any check fails, retain the evidence for investigation and do not relabel
the artifact as verified. Never replace the manifest with a hand-written
“passed” status.

## Persistent data, storage, and backups

The packaged launcher sets the per-user workspace to:

```text
%APPDATA%\VizShift\
```

The database file is `%APPDATA%\VizShift\vizshift.db`. Uploaded objects are
under `%APPDATA%\VizShift\storage\`, and application backups are under
`%APPDATA%\VizShift\backups\`. Logs and launcher identity/lock files also live
in that workspace. Do not copy a live SQLite database or restore over a
running app.

Use **Settings → Local backups** for application-consistent backup controls.
There is no online restore flow. A restore or recovery operation must be planned
offline by an administrator, with the original retained and integrity,
WAL state, stored-file references, collisions, and symlinks reviewed first.
The launcher deliberately refuses to guess at or overwrite an existing
workspace.

### Optional first-launch carry-over

On first launch, the GUI asks whether to carry over an older extracted VizShift
source folder. Choose **No** to create a new workspace, or **Yes** to select
the old extracted folder; canceling exits without creating one. This is an
explicit offline copy, not an automatic merge. Before choosing Yes:

1. Stop the old server, all workers, and sync tools. The source database must
   be SQLite-checkpointed with a complete WAL state; never delete WAL files to
   make a check pass.
2. Keep the original folder unchanged. The destination must be empty, and an
   established destination is never overwritten.
3. Expect IT review if the source uses encrypted data requiring external keys,
   absolute filesystem references, `.env` configuration, incomplete WAL, or
   another unsupported/ambiguous layout. The launcher blocks or refuses these
   cases rather than guessing.

The launcher verifies write locks, the database, copied files, and stored
object references before publishing into the empty destination. Originals are
preserved. If the source is still open, import stops without overwriting
anything. After readiness, confirm the stable workspace path, package version,
and redacted runtime diagnostics in **Settings → About this local workspace**.

## Settings and external connections

Open **Settings → About this local workspace** for redacted version and runtime
diagnostics; no terminal is needed. After a carry-over, use this card to
confirm the stable workspace path and version. The packaged child process
starts with a restricted environment and does not inherit credentials from the
launching shell.
Optional AI and connector features can still use external networks when
configured in the application and may send the relevant data to those
external services. Review customer policy, egress controls, and provider
terms before enabling them.

## Source alternative

If no verified desktop ZIP is supplied, use `/api/download/source` or the
source repository. The supplied Windows source `Setup VizShift.cmd` installs
with `npm ci` and starts the server through PowerShell/direct Node commands;
`Start VizShift.cmd` likewise invokes the bundled entrypoint directly. That
path requires installed Node/npm, internet dependency downloads, and native
prerequisites, but does **not** require Bash. Unix `npm start`/`npm run dev`
still require Bash for their lifecycle scripts. Source development uses its `.data` database
and current-working-directory `data/storage` paths; source production may use
a per-user database, while its current-working-directory `data/storage`
remains in use unless explicit paths are configured. These paths are not the
packaged `%APPDATA%\VizShift` layout. If Windows blocks a supplied command or
script under execution policy, contact IT; do not bypass the policy.

## Retained verification evidence

The previous Windows build/runtime/browser results are retained under
`releases/windows/evidence-ci-run-*/`, alongside their matching versioned ZIP
and manifest. That earlier run established:

| Evidence | Result / limitation |
| --- | --- |
| Bundled Windows x64 Node runtime and native SQLite binding | Passed on an actual Windows runner |
| Fresh/repeated launch, spaces in paths, port conflict, interrupted startup | Passed |
| Browser introduction, three synthetic sample conversions, Qlik-file upload and report | Passed in Microsoft Edge |
| Browser resume, committed records and stored files after package replacement | Passed with the older same-build metadata fixture; **not** a historical-package upgrade |
| Offline carry-over and preservation of the original | Passed |

For a particular download, match its version, revision, size, and SHA-256 to
the manifest and evidence. Do not use this summary as evidence for a later,
untested build. Functional verification is not a dependency-security sign-off.
The separate clean-audit receipt does not qualify the historical-upgrade ZIP;
both checks must pass for the same candidate before broad distribution.

Compiled desktop packages do not contain the full developer source. Their
Developer / IT source download is disabled; obtain that ZIP from the original
download site. The source endpoint also refuses an incomplete export, after
checking the existing authentication and download gate.

The new harness instead pins the exact successful first-run **1.0.0** ZIP
(revision `5dbd412876809bccedec4fa0482b09338bb93427`) in
`packaging/windows/upgrade-baseline.json`. Its private
`jberon/VizShift` archive is a content-addressed Git commit
`656887f26870e0ad3fb8915d3a6a65c49ea0a51b`; the fetcher validates
immutable commit/tree/blob identities and ZIP hashes, never reads the mutable
retention tag as its source. The dedicated tag keeps the Git objects reachable
without Actions artifact expiry. Operators must keep the repository **private**
and must not delete its retention tag or archive; this is not WORM storage or
protection from admin deletion. The first-run ZIP has older checks and must
**never** be distributed as a currently qualified candidate.


### Measured historical upgrade

Run **36143638668** completed successfully on `windows-2022` on
2026-09-25 at 13:57:46 UTC. It opened the unmodified retained **1.0.0**
package (`5dbd412876809bccedec4fa0482b09338bb93427`), created synthetic
work, stopped that package and its worker, and then opened the genuinely
newer **1.0.1** package (`6d6d259dbac8639a776f3c5e0dffbcf321f363d9`).
The server, worker, and launcher binaries differed; neither package's release
metadata was rewritten.

The run preserved four conversions and reports, three nondefault saved
settings, 14 stored files, all three files in the historical backup, workspace
identity, authenticated user identity, and browser resume. Both packages
contained the same 17 migrations. **No schema change was tested**:
the recorded verdict is `not_tested_no_pending_changes` with
`historicalSchemaMigrationTested: false`, unchanged schema/ledger hashes,
and empty pending/applied migration lists.

The exact schema-2 manifest, sanitized verification/browser records,
screenshots, Actions artifact receipt, and run provenance are committed under
[`docs/evidence/windows-upgrade-run-36143638668`](evidence/windows-upgrade-run-36143638668/README.md).
The candidate ZIP has SHA-256
`bb8baa1821e156ca1617e030d6c21fc51d0838296964a404e2499fd0c0e3761e`.
This run predates the mandatory `securityAudit` and `backupRestore` checks, so
its unchanged manifest does **not** satisfy the current combined download gate.
It proves this particular historical-package upgrade; it does not prove
historical schema migration, backup restoration, or every future upgrade.
No customer or production database was used.

### Measured historical backup restoration

Private Windows run
[`36155925508`](https://github.com/jberon/VizShift/actions/runs/36155925508)
passed the combined security, historical-upgrade, and separate `backupRestore`
gates on 2026-09-25. It restored the retained 1.0.0 package's actual backup
into two independent disposable workspaces, opened each with the 1.0.1
candidate, and verified all four conversions/reports, three encrypted settings,
the session secret, and 14 stored files. The encrypted case authenticated the
candidate-encrypted baseline bytes and rejected a wrong runner-only key.

The working upgrade fixture and source backup remained unchanged during both
restores. Objects came from a separate baseline storage snapshot, not the
SQLite backup, and no pending schema migration was available to test. See the
[original measured evidence and boundaries](evidence/windows-backup-restore-run-36155925508/README.md).
This receipt belongs to its exact candidate ZIP; it does not revalidate older
packages or publish a new download.
