# PBIX Postprocess Sidecar — Operator Runbook

> Status: shipped 2026-05-09 (Task #61). Windows-only by design —
> Power BI Desktop and Tabular Editor 2 are Windows applications.

## What it is

A standalone Windows agent (`tools/postprocess-sidecar/sidecar.ps1`)
that polls VizShift for newly-converted PBIX files, opens each one
with Tabular Editor 2, runs a measure-compile check, and reports a
terminal status back via a service-token HTTPS API.

The sidecar exists because the Linux conversion pipeline can prove
a PBIX is **structurally** valid (correct file format, well-formed
JSON, valid relationships) but cannot prove Power BI Desktop will
actually render and refresh it — Desktop is Windows-only. This
sidecar catches Desktop-only failures (DAX that compiles in our
translator but Desktop rejects, refresh credential issues, model
size limits) before the analyst sees them.

## Architecture

```
┌──────────────────────┐     ┌──────────────────────┐     ┌──────────────────────┐
│ VizShift worker     │     │ pbix_postprocess_    │     │ Windows sidecar      │
│ (Linux)              │ ──► │ jobs (queue table)   │ ◄── │ (Tabular Editor 2)   │
│ enqueues after       │     │ status: pending →    │     │ polls + claims +     │
│ PBIX completion      │     │ running → terminal   │     │ validates + reports  │
└──────────────────────┘     └──────────────────────┘     └──────────────────────┘
```

Best-effort: a sidecar outage **never** wedges the conversion
pipeline. The worker enqueues inside a try/catch; analysts still get
their PBIX even if the sidecar host is down. The conversion report
just won't carry a `pbixPostprocess` block.

## API surface

All sidecar endpoints require `Authorization: Bearer <POSTPROCESS_SERVICE_TOKEN>`
and use constant-time comparison server-side (mirrors the watcher pattern).

| Method | Path                                              | Purpose                                                              |
| ------ | ------------------------------------------------- | -------------------------------------------------------------------- |
| POST   | `/api/postprocess/jobs/claim`                     | Claim the next `pending` row                                         |
| POST   | `/api/postprocess/jobs/:id/pbix`                  | Download the generated PBIX bytes                                    |
| POST   | `/api/postprocess/jobs/:id/result`                | Report terminal status + log                                         |
| POST   | `/api/postprocess/jobs/:id/validated-pbix`        | Upload refreshed PBIX bytes (raw octet-stream, 500 MB cap)           |

The companion analyst-facing endpoint
`GET /api/postprocess/jobs/by-conversion/:conversionJobId` is **not**
service-token-authed — it uses the normal session + `analyst` role
gate and feeds the "View postprocess log" dialog in the conversion
report. Validated-PBIX bytes are stored under a per-job UUID for
forensic retrieval today; an analyst-facing download UX is tracked
as a follow-up (the bytes are accessible via the storage adapter
in the meantime).

Status enum (also persisted on `pbix_postprocess_jobs.status`):

- `pending` — queued by the worker
- `running` — claimed by a sidecar
- `passed` — opened, measures compiled, refresh succeeded
- `refresh_failed` — Desktop opened but refresh threw
- `measure_compile_failed` — Tabular Editor rejected one or more measures
- `desktop_open_failed` — Desktop refused to open the file
- `sidecar_error` — agent-side infra failure (network, etc.)

Audit actions emitted: `pbix_postprocess_enqueued`,
`pbix_postprocess_claimed`, `pbix_postprocess_completed`,
`pbix_postprocess_failed`. All four roll into the existing
SHA-256-chained audit log.

## Install

### Server side (one-time)

1. Generate a 64-char service token:
   ```bash
   openssl rand -hex 32
   ```
2. Add it to the VizShift `.env`:
   ```
   POSTPROCESS_SERVICE_TOKEN=<64-char hex>
   ```
3. Restart the VizShift app. New conversions enqueue postprocess
   rows automatically; older rows are not back-filled (that would be
   N round-trips against an idle queue — re-run the conversion if
   you need a postprocess record).

### Sidecar host (Windows Server 2019+ or Windows 10/11)

1. Install **Power BI Desktop** (current) — required for the .NET
   runtime + Analysis Services bits Tabular Editor depends on.
2. Install **Tabular Editor 2** (free, OSS) from
   https://github.com/TabularEditor/TabularEditor/releases. Default
   install path is `C:\Program Files (x86)\Tabular Editor\TabularEditor.exe`.
3. Copy `tools/postprocess-sidecar/sidecar.ps1` to the sidecar host
   (e.g. `C:\Program Files\VizShift\sidecar.ps1`).
4. Create a service account (recommended: dedicated AD user
   `svc-vizshift-postprocess`) with:
   - Local logon rights on the sidecar host
   - Read access to the VizShift `POSTPROCESS_SERVICE_TOKEN` secret
     (typically distributed via the same secret-management pipeline
     as `MSSQL_CONNECTION_STRING`)
   - Network access to `https://<vizshift-host>` on TCP 443
5. Smoke test interactively:
   ```powershell
   .\sidecar.ps1 `
     -ServerUrl     https://vizshift.internal `
     -ServiceToken  $env:POSTPROCESS_SERVICE_TOKEN `
     -WorkerId      "$env:COMPUTERNAME-postprocess"
   ```
   You should see `Polling... idle` lines and, when a conversion
   completes, `Job <uuid>: downloading PBIX → ...` followed by
   `passed` (or a specific failure status).
6. Wrap as a Windows service with **NSSM** (recommended):
   ```powershell
   nssm install VizShiftPostprocess powershell.exe `
     "-NoProfile -ExecutionPolicy Bypass -File C:\Program Files\VizShift\sidecar.ps1 -ServerUrl https://vizshift.internal -ServiceToken $env:POSTPROCESS_SERVICE_TOKEN -WorkerId $env:COMPUTERNAME-postprocess"
   nssm set    VizShiftPostprocess Start SERVICE_AUTO_START
   nssm set    VizShiftPostprocess AppStdout C:\ProgramData\VizShift\postprocess\sidecar.log
   nssm set    VizShiftPostprocess AppStderr C:\ProgramData\VizShift\postprocess\sidecar.log
   nssm set    VizShiftPostprocess ObjectName .\svc-vizshift-postprocess <password>
   nssm start  VizShiftPostprocess
   ```

## Deployment prerequisites

Before enabling sidecar polling in production:

1. Apply migration `migrations/mssql/0015_pbix_postprocess.sql` —
   the worker hook is gated on `POSTPROCESS_SERVICE_TOKEN`, but if
   the token is set without the table the first enqueue will
   throw and the conversion will log a warn. Run
   `npm run db:push` against the prod DB during the same
   maintenance window you flip the token.
2. Set `POSTPROCESS_SERVICE_TOKEN` (≥32 chars) on the **server**
   first, then on every sidecar host.
3. Roll out at least one sidecar host before flipping the token on
   the server so a backlog doesn't accumulate without a consumer.
4. To evaluate translated measures against the generated PBIX itself, run
   `tools/postprocess-sidecar/pbix-measure-listener.ps1` under the same service
   account and set `PBIX_MEASURE_EVALUATOR_ENDPOINT` on the server to its HTTPS
   `/measure/` listener. Bind the HttpListener certificate/URL ACL before
   starting it. The listener downloads the immutable PBIX object persisted by
   the mandatory worker build; it does not regenerate from mutable settings.

## Distribution format

The sidecar ships as a **PowerShell script** (`sidecar.ps1`)
intentionally — not a packaged `.exe`. Rationale:

- Operations can read the script in code review before signing it
  with their org cert; an opaque binary would not pass a typical
  hospital endpoint policy.
- Tabular Editor 2 is itself a `.exe` invoked out-of-process, so the
  sidecar's only Windows-specific dependency is PowerShell 5.1 (ships
  with every supported Windows Server build) plus `TabularEditor.exe`.
- NSSM wraps the script as a Windows service (see install steps
  above), giving operators the same single-service operational
  surface a packaged `.exe` would.

If your distribution policy *requires* a single binary, wrap the
script with `ps2exe` at release time and sign the resulting `.exe`
with your code-signing cert; the script is intentionally
self-contained (no module imports beyond stock PowerShell) so this
is a one-step packaging step at the release boundary.

## Validated PBIX download

When the sidecar uploads a validated (post-refresh) PBIX, the bytes
land under a per-job UUID via the storage adapter and the path is
recorded on `pbix_postprocess_jobs.validated_pbix_path`. **Analyst
download UX in this slice is intentionally limited to the original
`GET /api/download/:id`** (the freshly-generated PBIX). The
validated-PBIX bytes are retained for forensics + future "download
the artifact that actually opened in Power BI Desktop" UX (deferred
to a separate task). Operators can fetch validated bytes directly
from object storage by `validated_pbix_path` if needed for an
escalation in the meantime.

## Refresh required by default

The sidecar refuses to start without `-TestSourceConnectionString`.
A `passed` result MUST mean the PBIX both compiled AND refreshed
cleanly. For air-gapped deployments where there is genuinely no test
source, pass `-SkipRefresh` to opt out — every result will then
carry `refreshSkipped: true` so analysts know `passed` is
compile-only.

## Test source configuration (refresh step)

The sidecar **runs refresh by default** via Tabular Editor's C#
scripting host: every claimed PBIX has its data sources rebound to
`-TestSourceConnectionString`, then `Model.RequestRefresh(Full)` +
`Model.SaveChanges` are invoked. A non-zero TE exit on the refresh
phase is reported as `refresh_failed`; success keeps the row at
`passed` and the validated PBIX is uploaded back to VizShift.

Provisioning checklist:

1. Create a test source matching the production schema. Anonymize
   PHI (replace MRNs with sequential IDs, blank free-text fields).
2. Grant the sidecar service account `db_datareader` on the test DB.
3. Pass the connection string via `-TestSourceConnectionString` (or
   bind it through an environment variable in your NSSM service
   parameters so it never lands in command-line history).
4. For air-gapped installs that genuinely have no test source, pass
   `-SkipRefresh` — the sidecar will start without refresh creds
   and every result will carry `refreshSkipped: true` so the
   conversion report flags `passed` as compile-only.

## Fail-closed mode

Task #129 (2026-05-10). When the sidecar fleet goes silent for >5
minutes, the worker stops marking new conversions `completed`. Instead
it stamps them `completed_unverified` and writes a
`sidecarValidation` block onto the conversion report. The PBIX is
still downloadable, but analysts and downstream automation can tell
the file has not been opened in Power BI Desktop.

**Switch:** `SIDECAR_FAIL_CLOSED=true|false`. Default is `true` in
production (`NODE_ENV=production`), `false` in dev/test. Override per
environment in your Helm values overlay.

**Threshold:** `SIDECAR_FLEET_DOWN_MS` (default 5 × 60 × 1000 ms).
Mirrors the `for: 5m` duration on the Prometheus
`VizShiftPostprocessFleetDown` alert so the metric and the worker's
gating decision can never disagree.

**Predicate.** A fleet is DOWN when it is enabled (its
`POSTPROCESS_SERVICE_TOKEN` is set on the server) AND either:
1. its most recent successful claim is older than the threshold
   (heartbeat staleness — `lastClaimAt` advances on every claim
   round-trip, so 5 min without one means the sidecar is gone), OR
2. `lastClaimAt` is null AND there is pending work older than the
   threshold (covers the freshly-installed-but-broken case).

The same predicate (`computeFleetDown`) drives both the worker's
fail-close decision and the `vizshift_*_fleet_down` Prometheus
gauge — the metric and the gating decision can never disagree.
Disabled fleets are never DOWN, so Linux-only deployments without
sidecars are unaffected.

**Quiet-period note.** Because the alert is heartbeat-based, a fleet
that legitimately receives no work for >5 min (overnight, weekend,
between batch waves) will trigger the gauge → 1 → page. This is
intentional honesty: the platform cannot distinguish "no work" from
"sidecar host is dead" without a true heartbeat ping, and silently
falling back to backlog-gating would let a real outage hide. If a
deployment has long quiet periods, suppress with an Alertmanager
inhibit rule that mutes during the maintenance window, or augment
the Prometheus alert expression with `and on(...) sidecar_queue_depth > 0`
in `deploy/prometheus/alerts.yml` for that environment specifically.

**Recovery.** When the sidecar comes back and POSTs a `passed` result
to `/api/postprocess/jobs/:id/result`, the result handler promotes
the conversion from `completed_unverified` back to `completed` and
clears the `sidecarValidation` stamp — provided the visual-fidelity
fleet (if it was also DOWN) has likewise recovered.

**Audit trail.** Every fail-closed completion writes a
`conversion_completed_unverified` audit row **in place of** the normal
`conversion_completed` row, with `details.sidecarValidation` recording
which fleets were DOWN and the threshold that was applied. When a
recovered sidecar later promotes the job back to `completed`, no
additional audit row is emitted — the original
`conversion_completed_unverified` row plus the sidecar's own
`pbix_postprocess_completed` / `visual_fidelity_completed` row form
the full forensic trail.

**Metrics.** `vizshift_pbix_postprocess_fleet_down` (gauge, 0/1) +
`vizshift_conversions_completed_unverified_total` (counter).

## Troubleshooting

**Sidecar logs `401 invalid or missing service token`** — the
sidecar's `-ServiceToken` doesn't match the server's
`POSTPROCESS_SERVICE_TOKEN`, or the server-side token is shorter
than 32 chars. The server refuses tokens shorter than 32 chars by
design.

**Sidecar logs `403 postprocess job not owned by this worker`** —
the row was re-claimed by a different sidecar instance after this
one took it (typical when the sidecar's service-account host
restarts mid-job, and a second sidecar picks up the row before the
first's HTTP call lands). The server is the source of truth; the
losing sidecar bows out and polls again.

**Conversion completes but no postprocess row appears** — confirm
`POSTPROCESS_SERVICE_TOKEN` is set on the **server** (not just on
the sidecar). The worker hook is gated by that env var so Linux-
only deployments stay quiet.

**Tabular Editor exits 1 on every PBIX** — verify the editor path
in `-TabularEditorPath`. Default is
`C:\Program Files (x86)\Tabular Editor\TabularEditor.exe`. The
v3 path is different (`C:\Program Files\Tabular Editor 3\...`) and
the v3 CLI behaves differently — this sidecar is tested against v2.

**Queue grows unboundedly during sidecar outage** — by design.
Postprocess rows are kept indefinitely so an analyst can re-run them
once the sidecar is back. To clear stale `running` rows after a
sidecar crash, an admin can run:

```sql
UPDATE pbix_postprocess_jobs
   SET status = 'pending', worker_id = NULL, claimed_at = NULL
 WHERE status = 'running' AND claimed_at < DATEADD(minute, -30, SYSUTCDATETIME());
```

## What's out of scope

- Running on Linux / macOS (Power BI Desktop is Windows-only).
- Replacing the Linux structural validator (it stays as the cheap
  pre-check; sidecar is the deeper Desktop-only check).
- Visual diff / per-page fidelity score (covered by Task #10).
- A web UI for the postprocess queue itself (admins query
  `pbix_postprocess_jobs` directly via the existing SQL Server
  tooling). The conversion report carries the per-job badge; that's
  intentionally enough for analyst-facing surfaces.

---

# Air-gapped sidecar install


> Task #79. The customer's Windows tier is expected to have no
> internet egress. This runbook covers installing the postprocess
> + visual-fidelity sidecars from a local mirror only.

## TL;DR

1. On a connected workstation, mirror the installer pack to a network
   share (`\\fileshare\vizshift\sidecar-mirror\`).
2. Build the Packer image (`deploy/sidecar-vm/`) on a connected build
   host so all installers and Windows Updates land in the gold image.
3. Provision sidecar VMs from the gold image.
4. Bootstrap service tokens via `rotate-token.ps1` reading from your
   secret store (CyberArk / Vault / etc.).
5. Start the NSSM-wrapped services.

If you already have a gold image you trust, skip to §4.

## What needs to be mirrored

| Component | Where to put it | Why |
|-----------|-----------------|-----|
| Windows Server 2022 ISO | `mirror/iso/` | Base OS for Packer build |
| PowerShell 7.4 msi | `mirror/installers/PowerShell-7.4.msi` | Sidecar runtime |
| .NET 6 desktop runtime | `mirror/installers/dotnet-runtime-6.msi` | Tabular Editor + pbi-tools dep |
| Power BI Desktop installer (current) | `mirror/installers/PBIDesktopSetup_x64.exe` | Required for postprocess + render |
| Power BI Desktop installer (previous) | `mirror/installers/PBIDesktopSetup_x64_prev.exe` | Compatibility tier |
| Tabular Editor 2 (zip) | `mirror/installers/TabularEditor.zip` | Measure-compile check |
| pbi-tools (zip) | `mirror/installers/pbi-tools.zip` | Headless export-pages |
| NSSM 2.24 (zip) | `mirror/installers/nssm.zip` | Wraps the .ps1 as a service |
| CredentialManager PowerShell module | `mirror/modules/CredentialManager/` | Token-at-rest |
| winlogbeat 8.x msi | `mirror/installers/winlogbeat.msi` | Ship logs to central |
| VizShift sidecar source tree | `mirror/vizshift-sidecar/` | The two `.ps1` files + rotate-token scripts |

Where licensing forbids redistribution (Power BI Desktop, .NET runtime),
mirror to an internal share governed by your existing software-asset-
management process.

## Step 1 — Mirror

On a connected workstation:

```powershell
$mirror = "\\fileshare\vizshift\sidecar-mirror"
New-Item -ItemType Directory -Path $mirror, "$mirror\iso", "$mirror\installers", "$mirror\modules"

# PowerShell module — saved offline from PS Gallery
Save-Module -Name CredentialManager -Path "$mirror\modules"

# Windows Update offline package — see Microsoft Update Catalog
# (https://www.catalog.update.microsoft.com), download all KBs flagged
# critical/security and drop into $mirror\windows-updates\

# All vendor installers — download interactively, hash-check, copy
```

Sign the mirror manifest:

```powershell
Get-ChildItem -Recurse -File $mirror | Get-FileHash -Algorithm SHA256 |
  Export-Csv -NoTypeInformation "$mirror\manifest.csv"
```

Hand the manifest to your security team for a baseline before the
mirror is moved to the air-gapped network.

## Step 2 — Build the gold image (one-time)

On a connected build host with Packer ≥ 1.10:

```bash
cd deploy/sidecar-vm
packer init template.pkr.hcl
packer build \
  -var "iso_url=file://path/to/mirror/iso/windows_server_2022.iso" \
  -var "iso_checksum=sha256:abc..." \
  -var "winrm_password=..." \
  -var "syslog_host=logs.internal" \
  template.pkr.hcl
```

Outputs land in `output-vhdx/` and `output-qcow2/`. Move them to the
air-gapped network via your DTA (data transfer agent) or signed-USB
process.

## Step 3 — Provision a sidecar VM

Hyper-V:

```powershell
New-VM -Name vizshift-sidecar-01 -Generation 2 -MemoryStartupBytes 8GB `
  -VHDPath "C:\VMs\vizshift-sidecar-01.vhdx"
Copy-Item "...\output-vhdx\packer-windows_2022.vhdx" "C:\VMs\vizshift-sidecar-01.vhdx"
Set-VMProcessor -VMName vizshift-sidecar-01 -Count 4
Start-VM vizshift-sidecar-01
```

KVM/Proxmox: import the qcow2 via your standard import flow.

The gold image first-boots into a specialize phase that takes ~3 min.

## Step 4 — Bootstrap service tokens

On the freshly-provisioned VM:

```powershell
# Read the tokens from your secret store (this example uses an
# offline-cached one-time reveal; use whatever your org standard is).
$ppToken  = Read-Host -AsSecureString "Postprocess service token (≥32 chars)"
$vfToken  = Read-Host -AsSecureString "Visual-fidelity service token (≥32 chars)"

# Convert SecureString -> plain text just long enough to pass to the
# rotate scripts (which immediately re-store as a SecureString in
# Credential Manager).
$ppPlain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ppToken))
$vfPlain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($vfToken))

& "C:\Program Files\VizShift\postprocess\rotate-token.ps1"    -NewToken $ppPlain -NoRestart
& "C:\Program Files\VizShift\visualfidelity\rotate-token.ps1" -NewToken $vfPlain -NoRestart
```

## Step 5 — Start the services

```powershell
Start-Service VizShiftPostprocess
Start-Service VizShiftVisualFidelity
Get-Service VizShift*
```

Verify the VizShift app sees the sidecars within 30s by polling
`/api/sidecar-status` from a workstation that can reach the API:

```powershell
Invoke-RestMethod https://vizshift.internal/api/sidecar-status `
  -Headers @{ Cookie = "vizshift.sid=..." }
```

`pbixPostprocess.lastClaimAt` and `visualFidelity.lastClaimAt` should
update on the first conversion.

## Updating the gold image

Roll a new image whenever:

- A Power BI Desktop release lands (cadence: monthly).
- A Windows Update CU is required by ops.
- A sidecar `.ps1` change ships (rare; the scripts are stable).

Rebuild on a connected build host, snapshot, ship the qcow2/VHDX
through your DTA, and roll the sidecar fleet one host at a time —
the queue depth alert (`VizShiftPostprocessQueueStale`) will fire if
you take down too many at once.

## Troubleshooting

**`/api/sidecar-status` shows `enabled:false`** — the VizShift
*server* doesn't have `POSTPROCESS_SERVICE_TOKEN` /
`VISUAL_FIDELITY_SERVICE_TOKEN` set. The sidecar can be running and
healthy and `enabled` will still be false; the env-gating is
intentional so Linux-only deployments don't show stale-sidecar
banners.

**`stale:true` immediately after a fresh provision** — the gold
image's `created_at` rows in the queue tables predate the rotation.
Trigger one new conversion to seed a fresh `claimed_at`.

**Credential Manager not present on the VM** — the gold image bakes
it in; if you're retrofitting an existing VM, copy the module from
the mirror:

```powershell
Copy-Item -Recurse "\\fileshare\vizshift\sidecar-mirror\modules\CredentialManager" `
  "$env:ProgramFiles\WindowsPowerShell\Modules\"
```

---

# Visual fidelity sidecar


The visual-fidelity smoke test renders every page of a generated PBIX
in headless Power BI Desktop, diffs each rendered PNG against a Qlik
baseline screenshot, and surfaces the per-page % similarity score on
the conversion report's **Visual fidelity** tab.

The diff itself runs **server-side** (pixelmatch + 16x16 SSIM grid in
`server/services/visualDiff.ts`). The sidecar only renders + uploads
PNGs — it never owns scoring, threshold, or audit decisions.

## Architecture

```
worker (Linux)                          Windows render host
─────────────                           ───────────────────
runConversion()
  └─> enqueueVisualFidelityJob()  ───►  visual_fidelity_jobs (pending)
                                                │ poll
                                                ▼
                                        sidecar.ps1
                                        ├─ POST /jobs/claim
                                        ├─ POST /jobs/:id/pbix    (download)
                                        ├─ pbi-tools export-pages
                                        ├─ POST /jobs/:id/page    × N
                                        │   └─ server runs diff,
                                        │      stores heatmap,
                                        │      writes per-page row
                                        └─ POST /jobs/:id/result  (terminal)
```

## Required env on the server

| Var | Required | Notes |
|---|---|---|
| `VISUAL_FIDELITY_SERVICE_TOKEN` | yes (to enable) | ≥32 chars. Worker won't enqueue if unset. |

## Running the sidecar

Install Power BI Desktop and `pbi-tools` (community CLI). Then:

```powershell
.\sidecar.ps1 `
  -ServiceUrl "https://vizshift.example.com" `
  -ServiceToken "<32+ char token>" `
  -WorkerId "vf-render01"
```

Recommended: install as a Windows service via NSSM:

```
nssm install VizShiftVF powershell -ExecutionPolicy Bypass -File C:\vizshift\sidecar.ps1 ^
  -ServiceUrl https://vizshift.example.com ^
  -ServiceToken <token> ^
  -WorkerId vf-render01
nssm set VizShiftVF Start SERVICE_AUTO_START
nssm start VizShiftVF
```

## Baselines

The sidecar does NOT capture Qlik baselines. Two ingest paths:

1. **Best-effort REST capture at upload** — set
   `QLIK_BASELINE_BASE_URL` + `QLIK_BASELINE_TOKEN` on the server.
   Implementation lives in `server/services/qlikBaselineCapture.ts`
   (currently a no-op stub; site-specific Qlik integration is a
   follow-up task).
2. **Manual upload** — analysts POST PNGs to
   `/api/visual-fidelity/baselines/:conversionJobId?sheetId=...&sheetName=...`
   from the Visual fidelity tab.

Pages without a matching baseline are recorded as `no_baseline` and
do not contribute to the pass/review counts.

## Threshold

Default 0.85 (85% similarity). Admins can tune via
`PUT /api/visual-fidelity/threshold { threshold: 0.90 }`.

## Status semantics

Outer (`visual_fidelity_jobs.status`):

- `passed` — all rendered pages cleared the threshold (or no
  baselines existed and the sidecar reported `no_baseline`).
- `partial` — at least one page below threshold (`requires_review`).
- `render_failed` — pbi-tools / Power BI Desktop produced no pages.
- `sidecar_error` — fatal sidecar exception (PBIX download died,
  Power BI Desktop crashed, etc.).
- `no_baseline` — no Qlik baselines available for this conversion.

Per-page (`visual_fidelity_pages.diff_status`):

- `passed` — `combined_score >= threshold`.
- `review` — below threshold; `requires_review = 1`.
- `no_baseline` — no matching baseline for this page.
- `render_failed` — sidecar failed to produce a PNG for this page.
- `diff_failed` — server-side diff threw (e.g. corrupt PNG).

## Queue cleanup

Stuck `running` rows are reaped by the same lease/crash-recovery
machinery as the PBIX postprocess queue (claim CTE +
`WITH (UPDLOCK, READPAST, ROWLOCK)`). To force-clear during incident
response:

```sql
UPDATE visual_fidelity_jobs
   SET status = 'sidecar_error',
       error_message = 'force-cleared',
       completed_at = SYSUTCDATETIME()
 WHERE status = 'running'
   AND claimed_at < DATEADD(hour, -2, SYSUTCDATETIME());
```

## Fail-closed mode

Task #129 (2026-05-10). Same contract as the PBIX postprocess
sidecar — see `docs/sidecars.md` § Fail-closed mode for
the full description. Summary:

- Switch: `SIDECAR_FAIL_CLOSED=true|false` (default true in prod).
- Threshold: `SIDECAR_FLEET_DOWN_MS` (default 5 min).
- When this fleet is DOWN > threshold, new conversions are stamped
  `completed_unverified` with `sidecarValidation.downFleets`
  including `"visual_fidelity"`.
- When this fleet recovers and posts a `passed` result, the
  `/api/visual-fidelity/jobs/:id/result` handler promotes the
  conversion back to `completed` (provided the postprocess fleet, if
  also DOWN, has recovered too).
- Alert: `VizShiftVisualFidelityFleetDown` (severity `page`, `for: 5m`).
- Metric: `vizshift_visual_fidelity_fleet_down` (gauge, 0/1).

## Out of scope

- Per-site Qlik REST integration for automatic baseline capture.
- Auto re-run of failed renders (currently manual via Re-convert).
- A web UI for the visual-fidelity queue itself (visible only via
  the per-job conversion report tab).
