# PHI retention and durable purge ledger

PHI blob retention is **disabled by default**. `RETENTION_PURGE_AFTER_DAYS=0`
(the default) performs no discovery or deletion. Enabling destruction requires a
positive value supplied by an operator with deployment access; the admin UI is
read-only.

The effective policy also uses:

- `RETENTION_SWEEP_INTERVAL_MS` — worker sweep cadence.
- `RETENTION_PURGE_BATCH_SIZE` — maximum jobs discovered in one bounded sweep.
- `RETENTION_PURGE_LEASE_MS` — parent fencing-lease duration.
- `RETENTION_PURGE_DELETE_TIMEOUT_MS` — per-object provider deadline (clamped
  below the parent lease).
- `RETENTION_PURGE_RETRY_BASE_MS` and `RETENTION_PURGE_RETRY_CAP_MS` — bounded
  exponential-backoff floor and ceiling.
- `RETENTION_PURGE_MAX_ATTEMPTS` — finite attempt budget before terminal
  failure.
- `RETENTION_PURGE_RECONCILIATION_BATCH_SIZE` — maximum objects inspected by a
  reconciliation pass.

These are non-secret tuning values. Provider credentials remain in the normal
secret-management mechanism and must not be placed in these variables.

## Durable ledger and lifecycle

Discovery creates an immutable purge-job identity for each conversion job and
an immutable per-object ledger entry for every source, output, and derived blob
known at discovery time. Object paths are required internally to delete data,
but are never returned by the operator API. Re-running discovery does not
replace history or create a second identity for the same work.

Both parent jobs and object entries use these exact states:

- `pending` — durable work exists and is waiting for its next attempt.
- `running` — a worker holds an unexpired lease for the current generation.
- `succeeded` — deletion was acknowledged and durably recorded.
- `retryable_failed` — a bounded attempt failed and is delayed by backoff.
- `terminal_failed` — the retry budget was exhausted; an operator must inspect
  and resolve the failure.

A claim increments a generation and records the parent lease. Every write made
by that worker is fenced by lease owner and generation, so a stale worker
cannot acknowledge work after lease expiry or after another worker reclaims
it. Retries use bounded exponential backoff and a finite attempt budget rather
than tight or unlimited loops.

Objects are acknowledged individually. This makes the delete/acknowledgment
crash window explicit: if the provider delete succeeds but the process crashes
before the database acknowledgment, the next attempt repeats an idempotent
delete and then records success. A parent reaches `succeeded` only after all of
its object entries succeed. The final conversion-job purge marker and chained
`retention_purged` audit event are committed atomically, so neither can exist
without the other.

Audit rows and ledger evidence are retained; the purge deletes blob content,
not the evidence describing the operation.

## Reconciliation

Reconciliation records one of:

- `unchecked` — not inspected yet.
- `confirmed_absent` — the provider positively confirmed absence.
- `drift_present` — an object recorded as deleted is present; it is returned to
  retryable work.
- `unknown` — inspection could not establish presence or absence.

Absence is never inferred from a timeout, authorization error, unavailable
provider, or other inconclusive response. In particular, reconciliation never
fabricates deletion success: only a positive provider acknowledgment can
produce `confirmed_absent`. Drift and unknown results remain visible to
operators.

## Sweeps and operator visibility

Each sweep has a durable database record with worker, start/completion times,
status, discovered and claimed jobs, deleted objects, retryable and terminal
failures, drift and unknown counts, and a sanitized error when the sweep
itself fails. These records replace the former mutable
`app_settings.retention:last_run` summary.

`GET /api/admin/retention` is admin-only and read-only. It returns the effective
policy and legacy terminal/purged/eligible counts for compatibility, plus
durable `purge` status:

- parent and object counts by lifecycle state;
- oldest unfinished eligibility time and next retry time;
- latest object success, latest sweep, and latest successful sweep;
- drift and unknown inspection counts; and
- a bounded attention list for running, retryable, terminal, and drifted
  objects, including job name/id, object kind, attempts, retry or lease time,
  reconciliation state, and sanitized error.

The response never includes object keys/paths, lease-owner identifiers, or raw
provider errors. `lastRun`, when present for compatibility, aliases the
database-backed latest sweep. A successful sweep means that bounded sweep
completed correctly; it does **not** mean every eligible object has already
been purged. Backlog, retries, terminal failures, drift, and unknown inspection
results must be evaluated separately.