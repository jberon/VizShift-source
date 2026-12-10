# AI Governance — Outbound PHI Classifier

> **Closed by Task #160 (2026-05-12, assessment gap G-ENT-05).** The
> per-org PHI policy admin UI ships in-app at **`/admin/phi-policy`**
> (`client/src/pages/admin/PhiPolicy.tsx`, wired in
> `client/src/App.tsx`). The customer still must commission the policy
> via that UI per
> [operator-handoff §2.5](./operator-handoff.md#2-first-90-days-operational-tasks)
> — pick the mode (`block` / `redact_then_send` / `allow_with_consent`),
> tune MRN regex patterns, set the INLINE LOAD threshold, upload the
> names allowlist (Bloom-filter hashed server-side; raw list discarded)
> — and confirm the OpenAI agreement covers the data class the chosen
> mode permits. Until commissioned, the chokepoint runs in default
> `block` mode so no PHI can leave by accident. The threat-model
> assessment-gap label **G10** (assessment-local numbering, distinct
> from Required-Guarantee G10 "Storage isolation") is closed by this
> work. See [`docs/honesty-policy.md`](./honesty-policy.md).
>
> Pre-task #75 (2026-05-09), the "no PHI to OpenAI" property was a
> sticky note in the threat model. This module turns it into a
> control: every outbound OpenAI call routes through the chokepoint
> in `server/services/openaiClient.ts`, which runs the payload
> through a per-org PHI policy and either blocks, redacts, or
> allows-with-consent.

## TL;DR for security reviewers

* Default policy: **block**. Any detected PHI refuses the OpenAI
  call with a structured `PHI_BLOCKED` error and writes an
  `ai_outbound_blocked` audit row.
* Policy can be relaxed only by an admin via
  `PUT /api/admin/phi-policy`. Every change emits a
  `phi_outbound_policy_changed` row in the SHA-256 audit hash chain.
* Detectors: MRN (configurable patterns), SSN, DOB-near-identifier,
  US phone, email, per-org name allowlist (Bloom filter), `INLINE
  LOAD` blocks > N rows.
* No PHI substring is ever included in error bodies, audit details,
  or logs. Detector outputs carry `{class, count}` only.
* The chokepoint is a single function (`applyPhiGate`) used by
  `runChatCompletion` and `runChatCompletionStream`. Direct use of
  the OpenAI client is reserved for the credentialless `models.list()`
  ping in `aiSettings.ts`.
* **Provider neutrality (Task #127).** The chokepoint sits ABOVE the
  provider abstraction, so the policy applies identically whether the
  install routes to OpenAI directly or to Azure OpenAI (managed
  identity or API-key). For Azure deployments the `model` parameter is
  rewritten to the deployment name AFTER the gate runs — the gate sees
  the original model id but the wire call uses the deployment, which
  keeps audit-row content stable across provider migrations.

## Detector reference

| Class | Triggered by | Notes |
| --- | --- | --- |
| `mrn` | Operator-supplied regexes (default: Epic `E\d{7}`, prefixed `MRN: \d{7,10}`, bare 9–10 digit numeric) | Extend for site-specific MRN shapes via `PUT /api/admin/phi-policy`. |
| `ssn` | `\d{3}-\d{2}-\d{4}` AND `SSN:\s*\d{9}` | Bare 9-digit numerics are intentionally NOT flagged as SSN — too many false positives. They land in `mrn` instead. |
| `dob` | `(DOB|D.O.B.|Date of Birth|Birthdate):\s*<date>` | Must be adjacent to an identifying token. Bare dates inside `SET vStartDate = '...';` do not trigger. |
| `us_phone` | `(###) ###-####`, `###-###-####`, `###.###.####`, with optional `+1`/`1-` country prefix | Bare 10-digit numerics without separators are NOT flagged (false-positive rate too high in `OrderID` columns). |
| `email` | RFC-lite `local@domain.tld` | Catches everything an analyst would type. |
| `name_allowlist` | Per-org Bloom filter populated from a names file | Names file uploaded via `PUT /api/admin/phi-policy/names`; server hashes it into a Bloom vector and persists ENCRYPTED. The names file itself is never persisted. |
| `inline_load_rows` | `LOAD * INLINE [ ... ]` block with more than `inlineLoadMaxRows` data rows (default 3) | Tightest catch for the "analyst pasted a patient list" failure mode. |

## Policy modes

| Mode | Behavior on PHI detection | Audit row |
| --- | --- | --- |
| `block` (default) | Throws `PhiBlockedError` (HTTP 451). Caller surfaces `code: "PHI_BLOCKED"` + matched class names + counts (no PHI). The OpenAI call is NOT made. | `ai_outbound_blocked` |
| `redact_then_send` | Every matched span is replaced with `<PHI:CLASS>` placeholders; rewritten payload is sent to OpenAI. | `ai_outbound_redacted` |
| `allow_with_consent` | Pass through unchanged. Caller MUST set `phiConsent: true` in the request body to assert the user attested. | `ai_outbound_consented` whenever PHI is detected — the SHA-256 chain must reflect every byte of PHI that left the install. No row is written when the payload was clean. |

## Admin REST surface

All endpoints `requireRole("admin")` and CSRF-protected via
`X-Requested-With`.

```
GET    /api/admin/phi-policy           # current snapshot (Bloom bits omitted)
PUT    /api/admin/phi-policy           # replace mode/classes/mrnPatterns/inlineLoadMaxRows
PUT    /api/admin/phi-policy/names     # upload names file → server hashes into Bloom
DELETE /api/admin/phi-policy/names     # clear Bloom
POST   /api/admin/phi-policy/test      # dry-run classify + verdict (no OpenAI call)
```

### Example: switching to redact mode

```bash
curl -X PUT https://vizshift.internal/api/admin/phi-policy \
  -H 'X-Requested-With: XMLHttpRequest' \
  -H 'Content-Type: application/json' \
  -b session.cookie \
  -d '{
    "mode": "redact_then_send",
    "classes": {"mrn":true,"ssn":true,"dob":true,"us_phone":true,
                "email":true,"name_allowlist":true,"inline_load_rows":true},
    "mrnPatterns": ["\\bE\\d{7}\\b", "(?:MRN)\\s*[:#]?\\s*(\\d{7,10})"],
    "inlineLoadMaxRows": 3
  }'
```

### Example: uploading a names allowlist

```bash
# `names` is one name per line; server hashes into a Bloom filter and
# persists it AES-256-GCM encrypted. The names file itself is never
# persisted.
jq -n --argjson names "$(jq -R -s 'split("\n")|map(select(length>0))' < names.txt)" \
  '{names: $names}' \
  | curl -X PUT https://vizshift.internal/api/admin/phi-policy/names \
    -H 'X-Requested-With: XMLHttpRequest' \
    -H 'Content-Type: application/json' \
    -b session.cookie \
    -d @-
```

## Change-control runbook for policy edits

1. The customer's security team raises a ticket with the proposed change
   (mode change, MRN pattern addition, allowlist refresh).
2. Admin runs `POST /api/admin/phi-policy/test` with a representative
   payload from the ticket and shares the verdict on the ticket.
3. Admin applies the change via the appropriate `PUT` endpoint.
4. The system writes a `phi_outbound_policy_changed` audit row
   (cryptographically chained) capturing `previous` + `next` snapshots.
5. Within 60 seconds (cache TTL) every app instance picks up the
   change. Multi-instance deployments may force a faster propagation
   by restarting the affected pods.
6. Security validates by triggering an AI Assistant request matching
   the ticket and confirming the audit-log entry shape.

## Security-review checklist

* [ ] OpenAI **or Azure OpenAI** tenant agreement covers both the
  `system` prompt contents (job names, counts, audit summaries) AND
  any user-typed question content. For Azure: confirm the BAA covers
  the chosen `deployment` and that the deployment region matches
  your organization's data-residency policy.
* [ ] If using Azure with managed identity: workload-identity / pod-
  identity binding is in place AND the role assignment scopes the
  identity to the specific Azure OpenAI resource (NOT the whole
  subscription).
* [ ] Default policy `block` is in effect at go-live; transitions to
  `redact_then_send` or `allow_with_consent` are tracked tickets.
* [ ] MRN pattern list reflects every MRN shape your organization issues
  (legacy + Epic + any subsidiary system).
* [ ] Names allowlist reflects current employee + patient surname
  exposure expectations; refresh cadence documented.
* [ ] `audit-chain-verify` preflight check runs nightly (G5) — this
  also covers `ai_outbound_*` and `phi_outbound_policy_changed` rows.
* [ ] Egress proxy / DLP appliance layered on top as defense-in-depth
  (out of scope for this module).

## Out of scope (explicit)

* **Inbound PHI scrubbing of OpenAI responses.** Responses are
  model-generated DAX, not patient data. The existing local DAX
  validator handles structural checks.
* **Real-time DLP appliance integration.** The customer's network team
  layers the DLP at the egress proxy.
* **Per-tenant policy.** This is single-tenant. The "per-org"
  language is a forward compatibility hook for a future multi-org
  release; today the policy is global to the install.
* **Detector versioning.** Adding a new detector class is a code
  change; the policy schema persists `classes: Record<PhiClass,
  boolean>` so a new class lands enabled-by-default for every install.
