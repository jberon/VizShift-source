# Documentation Honesty Policy

> **Why this exists.** Several VizShift docs make declarative claims —
> "closes G3", "RPO ≤ 1h committed", "fully automated PHI scrubbing" —
> that an external auditor reading the doc in isolation would take at
> face value. Some of those claims are conditional on operator-side
> operator action; others were aspirational scope with no implementation
> behind them (e.g. the Tableau ingestion claims removed in Task #147).
> This policy is the rule we follow to keep documentation auditable.

## Rules

### 1. "Closes Gx" requires a conditional banner

Any doc that claims to close an assessment gap **must** carry a banner
in the first 10 lines pointing at the specific operator-side
prerequisite that makes the claim true:

```markdown
> **Conditional close — operator action required.** This doc closes
> assessment gap **Gx** _only after_ the operator completes
> [operator-handoff §<row>](./operator-handoff.md#<anchor>):
> <one-line prerequisite>. Until then the gap is **mitigated** (control
> exists, code path lit, audit row emitted) but **not closed** for
> compliance evidence.
```

The banner uses the words **"Conditional close"** verbatim so a doc
sweep grep (`rg -n "Conditional close"`) can enumerate every claim.

If the gap genuinely closes purely from code (no operator action),
write **"Code-only close — no operator action required"** instead and
omit the operator-handoff link.

### 2. RPO/RTO/SLA numbers must name the host that proves them

Any RPO, RTO, p50/p95/p99, or other quantitative SLA must name the
test host or signed exercise that produced the number. If the number
is a target awaiting the first signed measurement, it must be tagged:

```markdown
> **Target, not measured.** RPO ≤ 1h is the design target; the first
> signed measurement is tracked by project task **#141** and will
> overwrite this value once the evidence is archived.
```

### 3. Aspirational scope is forbidden

A doc may not describe a feature that has no code behind it. If a
feature is planned but not built, it lives in
`docs/operator-handoff.md` §"Deferred items" or a tracked project task
— not in `threat_model.md`, `architecture.md`, or any user-facing
doc. Use the `Future` label and link to the tracking task only when
the deferred state is itself useful context (e.g. fallback explanation).

### 4. "Supported" requires a code anchor

The word "supported" / "supports" implies a working code path. If the
code is a stub or placeholder, use **"accepted"** (file is taken in,
nothing is done with it), **"detected"** (code recognizes the shape
but doesn't translate it), or **"future"**.

## Enforcement

- Quarterly doc sweep: `rg -n "closes G|Closes G|closes assessment gap"
  docs/ threat_model.md replit.md` — every hit must have a "Conditional
  close" or "Code-only close" banner within 10 lines above it.
- Quarterly aspirational-scope sweep: `rg -ni "supported|supports"
  docs/ threat_model.md` — manually triage each hit.
- New docs added without the banner are caught by the doc-honesty
  checklist in `docs/README.md` "Authoring new docs".

## Where to put the banner

| Location | Convention |
| --- | --- |
| At top of a feature doc (e.g. `docs/encryption.md`) | First blockquote, immediately after the H1. |
| In `threat_model.md` "Required Guarantees" rows | Append `(conditional close — see operator-handoff §X)` to the gap label. |
| In `replit.md` changelog one-liners | Append `(conditional close — see operator-handoff §X)` after the "Closes Gx" phrase. |
