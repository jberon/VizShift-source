# Disaster-recovery runbook

> **Conditional close — operator action required.** This doc closes
> assessment gap **G12** (and the audit-evidence half of **G5**)
> _only after_ the operator completes
> [operator-handoff §2.3](./operator-handoff.md#2-first-90-days-operational-tasks):
> run `scripts/dr-exercise.sh` end-to-end on the rehearsal host,
> archive the signed `evidence/dr-*.md`, and collect Operator / DR
> Lead / Audit signatures (project task #141). Until then RPO ≤ 1h
> and RTO ≤ 4h are **design targets, not measured numbers** — see §1
> for the per-row "Target, not measured" qualifiers. The chart,
> NetworkPolicy, ESO+Vault path, anti-affinity + PDBs ship and pass
> smoke; the SLA evidence is the operator's to produce. See
> [`./honesty-policy.md`](./honesty-policy.md).

This document is the single source of truth for
VizShift's disaster-recovery posture: the RPO / RTO design targets we
propose to the customer, the topology that backs them, the restore
procedure, and the quarterly exercise the platform team runs to make
the targets measured numbers and keep both honest.

> **Audience.** Platform engineers, DBAs, and the auditor signing off the
> quarterly exercise. **Sensitivity.** No PHI; safe to share with operators.

> **Scope — enterprise (`DB_PROVIDER=mssql`) deployments.** The backup,
> HA topology, and restore architecture in this runbook are all SQL
> Server-shaped and apply only to enterprise installs. **Local single-user
> installs** (the default embedded-SQLite provider) do not use any of this:
> back them up with `npm run db:backup` and restore by copying the data
> directory back into place. See [`./backup-restore.md`](./backup-restore.md),
> which documents the sqlite path correctly.

---

## 1. Commitments

> **Target, not measured.** Every quantitative row below is the
> design target. The first signed end-to-end measurement is tracked
> by [operator-handoff §2.3](./operator-handoff.md#2-first-90-days-operational-tasks)
> / project task **#141**. Once the signed exercise lands, ops will
> overwrite each "design target" cell with the measured number plus a
> link to the archived `evidence/dr-*.md`.

| Metric | Design target | Notes |
|---|---|---|
| **RPO** (Recovery Point Objective) | **≤ 1 hour** _(target, not measured)_ | Hourly transaction-log backups. Worst-case data loss = the unbackuped portion of the most recent hour. |
| **RTO** (Recovery Time Objective) | **≤ 4 hours** _(target, not measured)_ | From declare-disaster to "users can log in to the DR app". Includes restore + audit-chain verification + chart deploy. |
| **Audit chain integrity** | **bit-identical** | Restored audit_log MUST verify end-to-end via `verifyChain()`. A break is a release-blocking incident — see §6. |

These commitments are encoded in the quarterly exercise script
(`scripts/dr-exercise.sh`); the exercise WARNs at exit code 2 if either RPO
or RTO exceeds target, and FAILs at exit code 1 on a chain break.

---

## 2. Topology

Enterprise (`DB_PROVIDER=mssql`) installs support two HA models. Operators
pick one based on their existing SQL Server estate; the application layer is
identical either way (it's just ADO connection strings).

### 2.1 Always-On Availability Group (recommended, single-region HA)

```
                     ┌──────────────────────┐
                     │  k8s ingress (F5/    │
                     │  nginx-ingress)      │
                     └──────────┬───────────┘
                                │
                    ┌───────────┴───────────┐
                    │   Helm release        │
                    │  ─ web (HPA 2..N)     │
                    │  ─ worker (HPA 4..N)  │
                    │  ─ bridges (1 each)   │
                    └───────────┬───────────┘
                                │  TDS 1433
                ┌───────────────┴────────────────┐
                │       Always-On AG listener     │
                └─┬───────────────────────────┬───┘
                  │ sync commit               │ async commit
        ┌─────────┴─────────┐       ┌─────────┴─────────┐
        │  Primary replica  │──────▶│  Secondary (RO)   │
        │  (read-write)     │       │  (log shipping)   │
        └───────────────────┘       └─────────┬─────────┘
                                              │ log ship 1h
                                              ▼
                                    ┌──────────────────┐
                                    │  DR-region       │
                                    │  warm standby    │
                                    └──────────────────┘
```

- **Sync commit** between primary + local secondary → zero data loss for the
  committed-but-not-shipped hour during a primary failure.
- **Async log shipping** to a DR-region warm standby → 1h RPO during a
  region-loss event.
- The AG listener gives the app a single connection string; failover is
  transparent to the Helm release (sessions live in MSSQL via
  `connect-mssql-v2`, so a session held during failover survives the cut-over
  as long as the cookie is still valid).

### 2.2 Transaction-log shipping only (low-cost alternative)

For pilot installs that don't justify the AG operational overhead:

- Nightly `BACKUP DATABASE` to local `/backups/vizshift`.
- Hourly `BACKUP LOG` to the same path.
- `rsync` the backup dir to a DR-region object store every 15 minutes.
- DR-region runs the same Helm chart pinned to the production image digest,
  pointed at an empty MSSQL — only spins up at failover time.

RPO is the same (≤1h), RTO is closer to the upper bound (~4h) because the
DR-region database has to restore from cold backups before the app starts.

The ASCII diagram above is also published as a Drawio source at
`docs/architecture/dr-topology.drawio` so operators can edit for their
specific environment.

---

## 3. Backup configuration

### 3.1 Full backups — nightly

`scripts/backup-db.sh` is the canonical backup driver. Wire it from a systemd
timer on the **DB host** (NOT the app host — backups must not share their
credential surface with the application). Sample unit:

```ini
# /etc/systemd/system/vizshift-backup-full.service
[Unit]
Description=VizShift nightly full backup
[Service]
Type=oneshot
EnvironmentFile=/etc/vizshift/backup.env
ExecStart=/opt/vizshift/bin/backup-db.sh
User=vizshift-backup
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/backups/vizshift
```

```ini
# /etc/systemd/system/vizshift-backup-full.timer
[Unit]
Description=VizShift nightly full backup at 02:30
[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true
[Install]
WantedBy=timers.target
```

### 3.2 Transaction-log backups — hourly

Same shape, different SQL. Add a sibling timer:

```bash
# /opt/vizshift/bin/backup-log.sh
sqlcmd -S "$MSSQL_HOST" -U "$MSSQL_USER" -P "$MSSQL_PASSWORD" -b -Q "
  BACKUP LOG [$MSSQL_DB]
  TO DISK = N'$BACKUP_DIR/log_$(date -u +%Y%m%dT%H%M%SZ).trn'
  WITH FORMAT, INIT, COMPRESSION, CHECKSUM;
"
```

```ini
# /etc/systemd/system/vizshift-backup-log.timer
OnCalendar=hourly
```

### 3.3 Off-host shipping

The local `/backups/vizshift` dir must be replicated off-host within the RPO
window. Two acceptable patterns:

1. **rsync over SSH** to an off-site backup target every 15 minutes.
2. **AWS CLI / `azcopy` sync** to an immutable object-store bucket
   (S3 Object Lock or Azure Immutable Blob) — preferred for the
   ransomware-resilience story.

---

## 4. Restore procedure

### 4.1 Single-database restore (point-in-time recovery)

```bash
# 1. Stop the app (block writes — log replay below assumes no new writes)
#    `helm` has no `scale` subcommand; use `kubectl scale` for transient
#    drains, or `helm upgrade --set web.replicaCount=0 --set worker.replicaCount=0`
#    if you want the override to survive the next `helm upgrade`.
kubectl -n vizshift scale deployment/vizshift-web    --replicas=0
kubectl -n vizshift scale deployment/vizshift-worker --replicas=0

# 2. Restore the latest full backup with NORECOVERY
sqlcmd -S "$MSSQL_HOST" -U "$MSSQL_USER" -P "$MSSQL_PASSWORD" -b -Q "
  RESTORE DATABASE vizshift
  FROM DISK = N'/var/opt/mssql/backup/db_LATEST.bak'
  WITH NORECOVERY, REPLACE,
       MOVE 'vizshift'     TO '/var/opt/mssql/data/vizshift.mdf',
       MOVE 'vizshift_log' TO '/var/opt/mssql/data/vizshift_log.ldf';
"

# 3. Apply each log backup chronologically with NORECOVERY (last one with RECOVERY)
for f in /var/opt/mssql/backup/log_*.trn; do
  if [ "$f" = "$LAST_LOG" ]; then RECOV="WITH RECOVERY"; else RECOV="WITH NORECOVERY"; fi
  sqlcmd ... -Q "RESTORE LOG vizshift FROM DISK = N'$f' $RECOV;"
done

# 4. Verify the audit chain
npx tsx scripts/restore-drill.ts --dump /var/opt/mssql/backup/db_LATEST.bak

# 5. Bring the app back up
kubectl -n vizshift scale deployment/vizshift-web    --replicas=2
kubectl -n vizshift scale deployment/vizshift-worker --replicas=4
```

### 4.2 DR-region failover

The DR-region cluster runs the identical Helm chart pinned to a
known-good image digest from its archived `release-identity.json`, scaled to
**zero** during normal operation:

```bash
# At declare-disaster time (the DR overlay sets replica counts):
KUBECONFIG=$DR_KUBECONFIG scripts/helm-release.sh deploy \
  --identity /secure/releases/release-identity.json \
  --release vizshift --namespace vizshift \
  --values values-enterprise.yaml --values values-prod-ha.yaml \
  --evidence-dir /var/log/vizshift/deployment-evidence
# DNS cut-over: change vizshift.example.org A-record to DR-region LB
```

The connection string the chart hands the workload via ESO points at the
DR-region MSSQL listener; that DB has been receiving log shipping
continuously and just needs the final log applied + RECOVERY before the
chart's pods reach Ready.

---

## 5. Quarterly exercise procedure

`scripts/dr-exercise.sh` is the one-stop orchestrator. Run quarterly,
attach the generated report to the audit packet.

```bash
EVIDENCE_DIR=/var/log/vizshift/dr-evidence \
VIZSHIFT_RELEASE_IDENTITY=/secure/releases/release-identity.json \
VIZSHIFT_DR_VALUES=/secure/config/values-dr.yaml \
  bash scripts/dr-exercise.sh
# Report lands at /var/log/vizshift/dr-evidence/dr-YYYY-MM-DDTHHMMSS.md
```

### Exercise scope (what it actually validates)

| # | Check | Validates |
|---|---|---|
| 1 | RPO measurement (age of newest log backup) | Backup pipeline is healthy |
| 2 | `restore-drill.ts` against the latest full backup | Backup is restorable + audit chain is intact |
| 3 | Helm chart install in an isolated DR namespace | Chart installs with the exact production digest + rollout becomes Ready |
| 4 | Deployment identity evidence | Exact digest, full commit, source tag, release, namespace, and before/after state are recorded |
| 5 | Tear down (or `--keep` for the auditor) | Exercise leaves no production drift |

### Evidence template

The exercise script renders a markdown report with:

- Started/finished timestamps + operator + hostname.
- Exact digest reference, full source commit, and source tag.
- Per-step PASS/FAIL with timing.
- Final summary table comparing measured RPO/RTO to target.
- Sign-off lines for Operator, DR Lead, Audit.

That report IS the audit evidence — store it on WORM-capable storage with
the same retention as the audit log (7 years for a HIPAA posture).

### Operator-host requirements

The exercise is **not runnable from a CI runner or dev sandbox**. The
rehearsal host must provide all of the following — synthesizing any of
them defeats the audit purpose of the run:

| Requirement | Why |
|---|---|
| `$VIZSHIFT_BACKUP_DIR` populated with a real `db_*.bak` + ≥24h of `log_*.trn` | Step 1 measures RPO from real log timestamps; Step 2 actually restores |
| Network reachability + creds for the source MSSQL host (admin: `CREATE DATABASE` / `DROP DATABASE`) | restore-drill.ts spins up `vizshift_drill_<ts>_<rand>` and drops it on exit |
| `sqlcmd` on `$PATH` (or `VIZSHIFT_COMPOSE_FILE` set for container mode) | restore-drill.ts shells out for RESTORE FILELISTONLY + RESTORE DATABASE |
| `$VIZSHIFT_DR_KUBECONFIG` for an isolated DR cluster (or scratch namespace) | Step 3 deploys the digest-pinned chart against the database endpoint selected by `VIZSHIFT_DR_VALUES` |
| `helm` + `kubectl` on `$PATH` | The digest-only deploy and rollout checks require both tools |
| Production `release-identity.json` and `VIZSHIFT_DR_VALUES` | Step 3 deploys the same immutable digest as production without recording secret values |
| Production image digest available in the DR cluster's registry | Step 3 pulls the exact bytes identified by `repository@sha256:…` |

The script writes its evidence file to `$EVIDENCE_DIR` (default
`./dr-evidence`). The repo's `evidence/` directory is gitignored for
real run outputs (only `README.md` + `dr-template.md` are tracked) — the
signed file is archived to WORM storage per §6, not committed.

### Run notes (history)

| Date | Operator | Outcome | Evidence |
|---|---|---|---|
| _pending — Q2 2026_ | _customer platform team_ | _first end-to-end exercise; once executed, link the WORM path here_ | _e.g. `s3://example-audit-worm/vizshift/dr/dr-2026-MM-DDTHHMMSSZ.md`_ |

### Cadence

- **Q1, Q2, Q3**: shorthand exercise (`scripts/dr-exercise.sh` against a
  scratch namespace; no DNS cut-over).
- **Q4**: full exercise — same script BUT with a real DNS cut-over to the
  DR-region cluster, run the morning of a maintenance window, hold for 1
  hour, cut back. Evidence report includes the cut-over latency
  measurement and any user-visible impact.

---

## 6. Audit-chain handoff verification

The SHA-256 hash chain in `audit_log` is the legal record of every
state-changing action in the system. A restored copy of the database MUST
re-verify end-to-end before it serves traffic — otherwise an undetected
chain break would let an attacker tamper with a backup and have the
restored system silently accept it.

This is enforced by `scripts/restore-drill.ts`:

- Walks every row in `audit_log` ordered by `id`.
- Recomputes `prev_hash || row_payload → SHA-256` and compares to
  the stored `hash`.
- Exits **2** on any mismatch — an exit code distinct from
  generic restore failure (1) so cron / journald alerting can page on
  chain breaks specifically.

If `restore-drill.ts` exits 2 in production:

1. **Halt the cut-over immediately** — do NOT bring up the restored DB.
2. Capture the failing row IDs from the script's stderr.
3. Cross-reference with the production `audit_log` to determine whether
   the break is in the source (active tampering / bug) or the restored
   copy (backup corruption).
4. Notify the Privacy Office within 1 business hour — this is a HIPAA
   accountability gap event regardless of root cause.

---

## 7. Multi-replica trust boundaries

The chart adds three trust boundaries that didn't exist in the
single-VM Compose deployment:

| Boundary | Risk | Mitigation |
|---|---|---|
| Pod ↔ pod (same release) | Compromised pod can hit `/api/admin/*` on another web pod | Same RBAC enforcement runs in every pod; no inter-pod trust |
| Pod ↔ KEK provider | Egress to Azure Key Vault / Thales gives access to wrap/unwrap | NetworkPolicy egress allowlist + workload-identity binding (no static credentials in the pod) |
| Pod ↔ Vault (ESO) | Compromised pod can pull secrets directly | NetworkPolicy denies egress; only the External-Secrets-Operator pod has Vault network access |

The default-deny NetworkPolicy + per-egress allowlist (see `values.yaml`)
is the primary control. ESO running in its own namespace with its own
SA + a Vault AppRole that only permits read on the VizShift secret path
gives operational separation: an exploited app pod cannot pivot to other
workloads' secrets even if it could reach Vault directly.

---

## 8. Related docs

- `docs/backup-restore.md` — operational reference for `backup-db.sh` and
  `restore-drill.ts` outside the DR context.
- `docs/operations.md` — daily checks, force-actions, scaling.
- `docs/operations.md` — Prometheus + alerts (the queue-depth gauges
  here drive the worker HPA).
- `deploy/helm/vizshift/README.md` — chart reference + Prometheus Adapter
  wiring for HPA custom metrics.
- `threat_model.md` §Multi-replica trust boundaries — security rationale
  for the NetworkPolicy egress allowlist.
