# Access Management — RACI + SOP

> Task #137 (2026-05-10). Owns the operational story for the
> AD/Entra group → VizShift role mapping. The technical surfaces
> (`server/auth/oidc.ts`, `server/auth/saml.ts`,
> `server/services/groupRoleMappingSettings.ts`,
> `server/routes/groupRoleMapping.ts`,
> `client/src/pages/admin/GroupRoleMapping.tsx`) all exist; this
> document closes the "who owns the table?" gap that the
> assessment flagged.

## TL;DR

Until Task #137 the mapping that turns an IdP group claim into a
VizShift role lived only in environment variables (`OIDC_ROLE_MAP_*`,
`SAML_ROLE_MAP_*`). It worked, but the operational owner was
undefined and "who promoted Bob to admin three weeks ago?" required
grepping git history for env-file edits.

The admin UI at `/admin/group-role-mapping` now lets the customer's
IAM team manage the mapping directly. Every edit is audited under
`group_role_mapping_changed` with a structured diff so the audit
chain answers ownership questions without out-of-band investigation.

## RACI

| Activity                                                 | R                       | A                       | C                       | I                       |
| -------------------------------------------------------- | ----------------------- | ----------------------- | ----------------------- | ----------------------- |
| Defining IdP groups (Entra ID, ADFS)                     | Customer IAM            | Customer IAM Director   | VizShift platform team | VizShift end users     |
| Mapping IdP groups → VizShift roles                     | Customer IAM            | Customer IAM Director   | VizShift platform team | VizShift admins        |
| Reviewing mapping change audit rows quarterly            | Customer IAM            | Customer Compliance     | VizShift platform team | Customer Internal Audit |
| Investigating "user has unexpected access" reports       | VizShift platform team | VizShift platform team | Customer IAM            | Affected user           |
| Approving an emergency env-var mapping change (off-UI)   | VizShift platform team | VizShift platform team | Customer IAM Director   | Customer Compliance     |
| Reverting the DB override (revert to env-only fallback)  | Customer IAM            | Customer IAM Director   | VizShift platform team | Customer Compliance     |

## Standard Operating Procedure

### Adding a new mapping

1. The IdP team creates the new group in Entra ID and assigns the
   intended members.
2. A customer IAM operator (admin role in VizShift) opens
   `/admin/group-role-mapping`.
3. They use the **Effective permissions** tool first — paste the
   group name as a single-line group claim and confirm the resolved
   role *before* saving.
4. They add a row `<group>=<role>` in the **Mapping** textarea and
   click **Save**. The save records a `group_role_mapping_changed`
   audit row with the structured diff.
5. Affected users see the new role on their next sign-in (existing
   sessions are unaffected — this matches the documented contract
   in `docs/sso.md`).

### Changing an existing mapping

1. Use the **Effective permissions** tool against a representative
   user's expected group claim — note both the resolved role *and*
   the user's `storedRole`. A `drift` badge means the next sign-in
   will sync to the new role.
2. Edit the row in the textarea and **Save**.
3. Open the diff in **Change history** to confirm the audit row
   captured the intended `from` → `to` transition.

### Reverting

- "Revert to env-only" deletes the DB override entirely. The audit
  row records every key that was dropped. The env-driven defaults
  immediately take effect for the next sign-in.

### Investigating an access incident

1. Pull the user's stored role: search the Users admin or query
   `users.role` directly.
2. Open `/admin/group-role-mapping` and run the **Effective
   permissions** tool with the user's actual IdP group claims (you
   can copy them from a recent SSO callback log line). The
   `defaultRoleApplied` and `matchedGroup` fields tell you which
   mapping rule fired.
3. If the result is unexpected, walk the **Change history** panel
   for the most recent `group_role_mapping_changed` audit row that
   touched the matched group. Every row carries `username`,
   `ipAddress`, and the structured diff.
4. If the actual claims don't match what the IdP says it sent, the
   bug is upstream — escalate to the customer's IAM team. Otherwise, edit
   the mapping (or revert) and document the change in the audit
   log via the **Save** button (no out-of-band edits — they bypass
   the audit chain).

## Historical (as-of) effective-permissions

The Effective Permissions tool accepts an optional **As of** timestamp.
When supplied, the resolver replays `group_role_mapping_changed` audit
rows to reconstruct the DB-managed override that was active at that
moment, then runs the same highest-privilege resolver against it. This
answers forensic questions like *"what role would Bob have been given
if he had signed in at 14:00 last Tuesday?"* without leaving the audit
chain.

**Caveat.** Env-driven `OIDC_ROLE_MAP_*` / `SAML_ROLE_MAP_*` values are
not audited (they're operator-edited config files outside VizShift's
control), so the env layer of a historical resolution always reflects
the current process. The DB-managed override layer is exact. For a
fully reproducible historical answer, capture an env snapshot in your
configuration-management tool (Ansible / Helm values / etc.) at the
same cadence you snapshot VizShift's audit chain.

## Out of scope (intentionally)

- **Time-bounded role grants.** Today every mapping is permanent
  until edited. A "grant admin for 24 hours" feature is on the
  research backlog and would need a scheduler + an automatic
  revocation audit row.
- **Replacing the group claim parser.** The OIDC and SAML callbacks
  still extract the configured `OIDC_ROLES_CLAIM` /
  `SAML_ROLES_ATTRIBUTE` from the IdP profile — only the
  *resolution* of those raw strings to roles is admin-managed.
- **Per-user mapping overrides.** This UI manages
  group-claim-to-role mappings only. To grant a single user a role
  unrelated to their groups, edit `users.role` directly via the
  user-admin route — that path is also audited (`user_scope_updated`).

---

# ABAC, departmental scoping & approval workflow


> **TL;DR — for security reviewers.** Every conversion job carries a
> `data_class` (`deidentified | limited_dataset | phi`) and a
> `department` tag. Every analyst/viewer carries an allowlist for both
> dimensions, sourced from SSO claims on each login. A request that
> targets a job outside the user's allowlist returns HTTP 403 and
> writes an `abac_scope_denied` audit row. Promotion to a Power BI
> workspace flows through a four-stage approval workflow
> (`draft → submitted → reviewed → approved`, plus `rejected`); each
> transition writes both a `conversion_approvals` history row and a
> SHA-256-chained audit row. **Conditional close — operator action
> required.** Closes assessment gap **G9** _only after_ the operator
> maps SSO group claims to `data_class` + `department` allowlists for
> every analyst/viewer (operator prerequisite: see
> [operator-handoff §2 first-90-days](./operator-handoff.md#2-first-90-days-operational-tasks)
> — a dedicated row for ABAC mapping is being added under project
> task #137). The admin UI for that mapping is tracked by
> project task **#137** in the project task tracker; until the mappings exist, every user gets
> the conservative empty-allowlist default and the engine **denies**
> rather than approving — the gap is mitigated by deny-by-default but
> not signed as a working control. See
> [`docs/honesty-policy.md`](./honesty-policy.md).

## 1. Why this exists

A HIPAA Security Rule contract typically requires that:

1. PHI exposure is bounded by **role + department + data class**, not
   role alone (RBAC-only is insufficient when a single org has 30+
   service lines).
2. Every promotion to a production Power BI workspace is **gated by
   a named approver**, separate from the analyst who built the
   conversion (separation of duties).
3. Every approval and every denied access attempt is **forensic-grade
   accountable** — preserved across user deactivation.

The pre-task system enforced (1) via role floor only, did not gate
(2) at all, and only audited (3) for explicit privileged actions.

## 2. Data model

### `users`

```sql
ALTER TABLE users ADD
  department_allowlist  NVARCHAR(MAX) NULL,  -- JSON array of strings
  data_class_allowlist  NVARCHAR(MAX) NULL;  -- JSON array of enum
```

`NULL` ≡ **no restriction** (admin-equivalent). `'[]'` ≡ explicit
deny-all. Local accounts created before the migration land here as
`NULL` for backwards-compat.

### `conversion_jobs`

```sql
ALTER TABLE conversion_jobs ADD
  data_class        VARCHAR(32) NOT NULL DEFAULT 'phi',
  workspace_target  NVARCHAR(256) NULL,
  approval_state    VARCHAR(32)  NOT NULL DEFAULT 'draft';
```

`data_class` defaults to `phi` so legacy rows backfill to the most
restrictive value (a deliberate fail-closed choice — operators can
re-classify after review).

### `conversion_approvals`

```sql
CREATE TABLE conversion_approvals (
  id              UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
  job_id          UNIQUEIDENTIFIER NOT NULL,    -- FK CASCADE
  from_state      VARCHAR(32)      NOT NULL,
  to_state        VARCHAR(32)      NOT NULL,
  actor_user_id   UNIQUEIDENTIFIER NULL,        -- FK NO ACTION
  actor_username  NVARCHAR(256)    NULL,        -- denormalized
  reason          NVARCHAR(MAX)    NULL,
  created_at      DATETIME2        NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX ix_conv_appr_job ON conversion_approvals (job_id, created_at DESC);
```

`actor_username` is **denormalized intentionally** so the forensic
record survives user deactivation. The actor FK is `NO ACTION` so a
deleted user nulls the FK but preserves the username string.

## 3. Decision matrix

`isInScope(ctx, target)` — the single source of truth, exported from
`server/middleware/scope.ts`:

| Role     | dept allowlist | data-class allowlist | Target dept | Target data class | Result |
| -------- | -------------- | -------------------- | ----------- | ----------------- | ------ |
| admin    | *any*          | *any*                | *any*       | *any*             | PASS   |
| analyst  | `null`         | `null`               | *any*       | *any*             | PASS   |
| analyst  | `["cardio"]`   | `["deid"]`           | `cardio`    | `deid`            | PASS   |
| analyst  | `["cardio"]`   | `["deid"]`           | `oncology`  | `deid`            | DENY   |
| analyst  | `["cardio"]`   | `["deid"]`           | `cardio`    | `phi`             | DENY   |
| analyst  | `["cardio"]`   | `["deid"]`           | `null`      | `deid`            | PASS   (open row) |
| analyst  | `[]`           | `[]`                 | `cardio`    | `deid`            | DENY   (deny-all) |

Empty allowlist arrays are an **explicit** deny-all signal: an SSO
claim that resolves to "no allowed departments" must NOT silently
fall through to "any department". Operators who want unrestricted
access for a user must either grant `admin` or explicitly clear the
allowlists to `NULL`.

## 4. Approval workflow

```
       submit                     review                approve
draft ────────► submitted ──────────► reviewed ───────────► approved
                  │                      │
                  │ reject               │ reject
                  ▼                      ▼
                rejected ◄───────────────┘
                  │
                  │ submit (resubmit after fixes)
                  ▼
              submitted
```

**Authorization floor** (enforced in `server/routes/conversionApproval.ts`):

| Route                                  | Role floor | ABAC scope | State precondition          |
| -------------------------------------- | ---------- | ---------- | --------------------------- |
| `POST /api/conversions/:id/submit`     | analyst+   | required   | `draft` or `rejected`       |
| `POST /api/conversions/:id/review`     | analyst+   | required   | `submitted`                 |
| `POST /api/conversions/:id/approve`    | **admin**  | required   | `reviewed`                  |
| `POST /api/conversions/:id/reject`     | analyst+   | required   | `submitted` or `reviewed`   |
| `GET  /api/conversions/:id/approvals`  | any auth   | required   | n/a                         |

`approved → *` is **forbidden** by the state machine. An approved job
that needs changes must be cloned via the existing `requeue` path —
this is intentional: an "approved" stamp must be immutable for the
HIPAA forensic record.

## 5. SSO claim mapping

OIDC and SAML pull allowlists from configurable claim/attribute keys:

| Variable                  | Default | Description                                    |
| ------------------------- | ------- | ---------------------------------------------- |
| `OIDC_DEPARTMENT_CLAIM`   | (unset) | Claim key holding the department list          |
| `OIDC_DATA_CLASS_CLAIM`   | (unset) | Claim key holding the data-class enum list     |

Both default to **unset** ≡ allowlists remain `null` (no restriction).
Operators wire the claim names from their IdP config:

```bash
# Entra ID example
OIDC_DEPARTMENT_CLAIM=extension_Department
OIDC_DATA_CLASS_CLAIM=extension_AllowedDataClasses
```

Claim values may be:
- A JSON array (`["cardiology", "oncology"]`)
- A comma- or semicolon-separated string (`"cardiology,oncology"`)
- A single string (`"cardiology"`)

Unknown data-class values are silently dropped (the enum is fixed).
Adds and removes from the IdP group propagate on the **next sign-in**
— there is no live polling.

## 6. Audit actions

Five new actions land on the SHA-256 chain in migration 0023:

| Action                  | Emitted by                                        | Details payload                                         |
| ----------------------- | ------------------------------------------------- | ------------------------------------------------------- |
| `conversion_submitted`  | state machine on `* → submitted`                  | `{from, to, reason}`                                    |
| `conversion_approved`   | state machine on `reviewed → approved`            | `{from, to, reason}`                                    |
| `conversion_rejected`   | state machine on `* → rejected`                   | `{from, to, reason}`                                    |
| `abac_scope_denied`     | `requireScope` middleware on 403                  | `{role, department, dataClass, *AllowlistCount}`        |
| `user_scope_updated`    | reserved (admin tooling — Task #98 follow-up)     | n/a                                                     |

The `abac_scope_denied` payload deliberately omits the full allowlist
to avoid leaking org structure into audit dumps. Counts + the
specific denied target are sufficient for forensic reconstruction.

## 7. Operational runbook

### Onboarding a new department

1. Create (or rename) the IdP group representing the department.
2. Add users to the group at the IdP.
3. No VizShift change needed — next sign-in pulls the new value.

### Revoking a user's scope

Remove them from the IdP group. Their next sign-in updates the
allowlist; **the existing session is NOT invalidated** (this matches
the documented behavior for role downgrades — see `docs/sso.md`).
Operators who need immediate revocation must additionally invalidate
the session via the admin tooling.

### Approving a conversion (analyst path)

```bash
# 1. Analyst submits
curl -XPOST -H "X-Requested-With: x" -b cookies.txt \
  https://vizshift/api/conversions/$ID/submit \
  -d '{"reason":"Cardiology Q1 dashboard ready for review"}'

# 2. Peer review
curl -XPOST -H "X-Requested-With: x" -b cookies.txt \
  https://vizshift/api/conversions/$ID/review

# 3. Admin approves (must be a different user from the submitter)
curl -XPOST -H "X-Requested-With: x" -b admin-cookies.txt \
  https://vizshift/api/conversions/$ID/approve \
  -d '{"reason":"All RLS rules verified against Section Access mapping"}'
```

### Rejecting a conversion

`reject` from `submitted` or `reviewed` → state becomes `rejected`.
The original analyst can re-submit from `rejected → submitted` after
fixes. The full back-and-forth is preserved in
`conversion_approvals`.

## 8. Out of scope (deliberate)

- **Live SSO polling.** Scope changes propagate at next sign-in. A
  follow-up task could add a webhook for SCIM-style push.
- **Admin UI for editing allowlists.** Today they're set entirely
  from SSO. A VizShift-internal override table is proposed as
  Task #98.
- **Multi-approver chains.** Today: single approver. The
  `conversion_approvals` history table is shaped to support
  multi-step ladders without a schema change.
- **Data-class re-classification audit.** Today the column is
  mutable via the existing job-update path. A follow-up task could
  add a dedicated `data_class_changed` action with from/to.

## 9. Migration safety

`migrations/mssql/0023_abac_approvals.sql` is **idempotent** — every
`ALTER TABLE ADD` is wrapped in a `COL_LENGTH(...) IS NULL` guard so
re-running the migration on a partially-applied schema is safe. The
paired `0023_abac_approvals.down.sql` drops every added column and
the new table; the new audit actions cannot be removed safely (they
appear in chained rows) so the down migration restores the 0022
check constraint and leaves orphan action strings as-is — operators
who truly need to roll back must purge those rows first (the runbook
calls this out).
