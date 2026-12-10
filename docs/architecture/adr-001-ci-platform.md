# ADR 001 — CI/CD platform: GitHub Actions

- **Status:** Accepted
- **Date:** 2026-05-09
- **Deciders:** Platform engineering, customer platform liaison
- **Supersedes:** —
- **Superseded by:** —

> **Code-only close — no operator action required.** Task #71 closes
> assessment gap **G1** (no enforced CI) by code: the workflow files
> live at `.github/workflows/`, every PR runs the gated pipeline, and
> the gates fail the build directly. No operator-side wiring is
> needed beyond enabling GitHub Actions on the fork. See
> [`../honesty-policy.md`](../honesty-policy.md).

## Context

Task #71 closed assessment gap **G1** (no enforced CI). We needed an
automated pipeline that gates every merge on type-check, full test
suite, build, preflight, dependency audit, SAST, and container scan;
publishes a signed container image with SBOM on tagged releases; and
that an enterprise architecture review board will accept as
production-grade.

Two viable choices were on the table:

| Option            | Pros                                                                                   | Cons                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **GitHub Actions** | Zero-setup for the GitHub-hosted repo; free OIDC for cosign keyless signing; first-class SARIF / code-scanning UI; broadest action ecosystem (Trivy, Semgrep, Syft, cosign all maintained). | Locks the pipeline to GitHub-hosted runners by default. Customer-internal runners require self-hosted runner setup (a separate operational burden, but supported). |
| **Azure DevOps**   | Native to an existing Azure footprint; familiar to platform teams already on it; integrates with Azure Container Registry without extra credential management. | Less mature SAST / container-scan ecosystem; SARIF integration is weaker; cosign keyless signing requires extra Federated Credential setup. |

## Decision

Adopt **GitHub Actions** as the primary CI platform, with the
`.github/workflows/ci.yml` and `.github/workflows/release.yml` files
as the canonical pipeline definition.

The decision is reversible: every gate the pipeline runs is also runnable
from `scripts/ci-local.sh` and the underlying npm scripts. Migrating to
Azure DevOps would mean translating two YAML files into
`azure-pipelines.yml` plus configuring three Azure DevOps service
connections (registry, OIDC for cosign, GitHub for source). No code
changes outside CI YAML would be required.

## Consequences

### Positive

- Every PR is gated on the same checks; merge-to-main is automated.
- Container images on tagged releases are cosign-signed (keyless OIDC,
  no key material to manage) and ship with a Syft SBOM both as a
  release asset and as a cosign attestation on the image. A customer
  security team can verify provenance with one command (see ADR §References).
- SARIF outputs from Semgrep and Trivy feed GitHub code scanning, so
  findings are visible inline in PR review without leaving the GitHub UI.
- The `scripts/ci-local.sh` mirror means a developer can run the same
  gates pre-push and catch failures in seconds rather than minutes.

### Negative

- Default GitHub-hosted runners are not on the customer's network. For
  pipeline steps that need to reach internal services (e.g. an internal
  npm registry, an internal SQL Server smoke environment), the operator
  must provision self-hosted runners. The release workflow is structured
  so the `gate` job can stay on GitHub-hosted runners while the
  `publish` job can be retargeted to a self-hosted runner via a
  one-line `runs-on:` change.
- `npm audit` against the public registry still requires outbound
  internet from the runner. For air-gapped CI this would need to be
  replaced with a snapshotted vulnerability database
  (e.g. `osv-scanner` against a synced OSV mirror).

### Neutral

- Pipeline secrets live in GitHub Actions secrets, not in the customer
  vault. For private-registry credentials we use repo secrets
  `REGISTRY_USERNAME` / `REGISTRY_PASSWORD`. Keyless cosign needs no
  long-lived secret.

## References

- `.github/workflows/ci.yml` — PR / main gate pipeline.
- `.github/workflows/release.yml` — tag-triggered release pipeline.
- `scripts/ci-local.sh` — local mirror.
- `docs/ci-cd.md` — operator runbook (failure debugging, false-positive
  process, signature verification, SBOM consumption).
- threat_model G1 (auth required) and G11 (dependency hygiene) — the
  guarantees this pipeline enforces on every release.
