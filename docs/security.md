# Security hardening

This document inventories VizShift's security controls and the operator's
responsibilities for a customer on-prem deployment. Where a control is
"operator-supplied" the application provides the hook but does not enforce
the policy itself.

## Threat model (one-page)

| Asset                          | Threat                                       | Control                                       |
| ------------------------------ | -------------------------------------------- | --------------------------------------------- |
| User credentials               | Theft via leaked DB                          | `scrypt` hashing, no plaintext anywhere        |
| Sessions                       | Hijack / replay                              | HTTP-only signed cookies, CSRF token, TLS     |
| Uploaded source files          | Tampering / unauthorized read                | RBAC + signed upload tokens (15 min TTL); **app-layer envelope encryption (AES-256-GCM per-blob DEK wrapped by a KEK provider — Local / Azure Key Vault / Thales CipherTrust). See `./encryption.md`.** |
| Generated PBIX outputs         | Unauthorized exfiltration                    | RBAC on download routes; audit on each pull; same envelope encryption layer.   |
| Audit log                      | Tampering / deletion                         | Append-only writes; off-DB archive (operator) |
| Database                       | Data exfiltration                            | TLS to DB (operator); least-priv DB role      |
| Container                      | Container escape                             | Non-root UID 1001; read-only image except `/data` |
| `/metrics`                     | Information disclosure                       | Network-layer firewall (operator)             |

## TLS

VizShift speaks plain HTTP on port 5000 inside the trust boundary. **The
reverse proxy is responsible for TLS.** Reference NGINX configuration:

```nginx
server {
  listen 443 ssl http2;
  server_name vizshift.<your-domain>;

  ssl_certificate     /etc/ssl/vizshift/fullchain.pem;
  ssl_certificate_key /etc/ssl/vizshift/privkey.pem;
  ssl_protocols       TLSv1.2 TLSv1.3;
  ssl_ciphers         HIGH:!aNULL:!MD5;
  add_header          Strict-Transport-Security "max-age=63072000" always;

  client_max_body_size 2g;          # PBIX uploads can be large
  proxy_request_buffering off;       # stream uploads through

  location / {
    proxy_pass         http://127.0.0.1:5000;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_set_header   X-Forwarded-For   $remote_addr;
    proxy_read_timeout 600s;           # long conversions
  }

  # See operations.md for the /metrics ACL block.
}

server {
  listen 80;
  server_name vizshift.<your-domain>;
  return 301 https://$host$request_uri;
}
```

Set `PUBLIC_BASE_URL=https://vizshift.<your-domain>` in `.env` so the
upload-token URLs the app issues match what the proxy will accept.

## Authentication

> **Local/sqlite mode (the default) has no sign-in at all** — auth is
> disabled and the app runs as a synthetic local admin. The authentication
> controls below (Passport, SSO, break-glass) apply only to enterprise
> (`DB_PROVIDER=mssql`) installs.

- Local Passport.js strategy with `scrypt` (Node `crypto.scryptSync`,
  16-byte salt, 64-byte derived key).
- Sessions stored in the app database — `SqliteSessionStore` in the default
  local/sqlite mode, or SQL Server via `connect-mssql-v2` under
  `DB_PROVIDER=mssql`. Cookie is signed with `SESSION_SECRET`, marked
  `HttpOnly`, `Secure` (when behind HTTPS), and `SameSite=Lax`.
- No password complexity policy enforced by the app — enforce at the
  identity layer (SSO when configured; otherwise a written policy).
- **Break-glass admin only.** Once SSO is configured, keep one local admin
  account as break-glass and rotate its password quarterly.

### Single Sign-On (OIDC, Sprint #9)

VizShift implements **native OIDC** as of Sprint #9. Setting `OIDC_ISSUER_URL`
and the related `OIDC_*` variables enables sign-in via any standards-compliant
IdP (Entra ID, ADFS, Okta, Keycloak, Auth0, Ping). Local username/password
remains available as a break-glass path. Group-claim → role mapping is
configurable. Just-in-time provisioning creates user rows on first sign-in.

Full setup with worked Entra ID and ADFS examples: **[`./sso.md`](./sso.md)**.

If you can't or won't run native SSO yet (e.g. legacy SAML-only IdP), the
identity-aware-proxy pattern still works:

- **NGINX + `oauth2-proxy`** in front of VizShift, validating tokens and
  forwarding `X-Forwarded-User` / `X-Forwarded-Email`.
- **F5 APM** in your organization's standard configuration; same pattern.
- The proxy passes through to VizShift, which still requires a local
  account *with the same username* — provisioning is currently manual until
  SCIM lands.

## Authorization

Three roles, monotone privileges:

| Role     | Can…                                                         |
| -------- | ------------------------------------------------------------ |
| viewer   | View dashboards, jobs, mappings; cannot mutate               |
| analyst  | All viewer; upload, run conversions, manage data sources     |
| admin    | All analyst; manage users, run force-actions, view audit log |

Enforced by `requireMinRole(role)` middleware on every protected route. RBAC
is server-side; the UI hides controls but does not enforce them.


## AI chat ownership & admin moderation

AI assistant conversations are user-owned records (in a healthcare
deployment they can brush against PHI). Ownership holds at three
independent layers, so no single bypass reopens cross-user access:

1. **Validation** — chat create/update payloads carrying a `userId` fail
   validation outright (the schema *rejects* the key instead of silently
   stripping it). The owner always comes from the session.
2. **Route policy** — non-owners get a uniform **404** (never 403) on every
   conversation surface, so the existence of another user's conversation is
   never confirmed.
3. **Storage guards** — the storage layer refuses conversation-ownership
   reassignment outright and verifies a message's parent conversation
   (existence + expected owner) at insert, so even a future code path that
   skips route middleware cannot reassign or cross-post.

The sibling chat surfaces follow the same three layers (Task #533):

- **Chat wizards** mirror conversations exactly: validation rejects a
  client-supplied `userId`; the owner is a dedicated required storage
  parameter; wizard ownership is immutable at the storage layer; and a
  wizard may only be linked (at create or re-parent) to a conversation
  that exists *and belongs to the same owner* — the cross-parent guard
  applied to messages. Non-owners get the uniform 404; admin cross-user
  reads/lists/writes follow the moderation table below with wizard
  surfaces (`wizard_get`, `wizard_list`, `wizard_update`).
- **User preferences** are always written under the authenticated actor:
  validation rejects any body `userId` (admins included — body-targeted
  writes into another user's preferences no longer exist), and the storage
  upsert is *keyed* by a server-supplied owner, so reassignment is
  structurally impossible. Admin support edits go through the
  `:userId`-scoped routes, where the target comes from the URL and
  `requireSelfOrAdmin` gates access (403 for non-admin mismatch — these
  URL-addressed routes predate the uniform-404 convention and confirm
  nothing beyond a user id).

Ownership is also **mandatory** (Task #534). Conversations created before
ownership was enforced could carry a NULL owner; under the strict owner
compare those rows matched no user — invisible zombie data, reachable only
through audited admin moderation. They were **deleted under the chat
retention decision** (see `docs/changelog.md`, 2026-08-24) by migration
`sqlite/0011` / `mssql/0058`, which also closes the class: the database
refuses new NULL-owner rows (sqlite `BEFORE INSERT`/`UPDATE` triggers; SQL
Server CHECK `chat_conversations_owner_chk`) and `createChatConversation`
asserts a non-empty owner id. `scripts/report-ownerless-chats.ts` reports
any ownerless rows (count/ids/dates only — never titles or content) and is
meant to run **before** upgrading, while the rows still exist. Because the
deletion is irreversible, both migration twins are classified
**forward-only** in `MIGRATIONS_POLICY.md`: no down file ships, rollback
hard-floors there, and applying on any non-fresh database — including the
sqlite boot auto-migrate path — requires `MIGRATION_FORWARD_ONLY_APPROVER`
(recorded on the audit chain on SQL Server).

Admin access to another user's conversation is a deliberate moderation
boundary (Task #246):

| Admin action on another user's chat | Result | Audit (`details.op`) |
| --- | --- | --- |
| Read conversation / messages / wizard | Allowed | `chat_admin_read` |
| List via explicit `?userId=` (conversations or wizards) | Allowed | `chat_admin_list` (param-less lists return the admin's *own* records) |
| Delete conversation | Allowed | `chat_admin_delete` (emitted after success) |
| Mint share link (support path) | Allowed | `chat_admin_share_created` (bearer token never recorded) |
| List share links | Allowed | `chat_admin_read` (`details.surface`: `shares_list`) |
| Revoke share link | Allowed | `chat_admin_share_revoked` (delete + chain row in ONE transaction) |
| Post message / edit feedback / update conversation or wizard | **403** `CHAT_ADMIN_WRITE_BLOCKED` | `chat_admin_write_denied` |

Audit rows carry pointers (conversation id, owner id, surface) — never chat
content or share tokens. Reads and denials are audited *before* the
response, with the append awaited: a failed chain write fails the request.
The mutating moderation paths (delete, share mint) go further — the
mutation and its chain row commit in **one storage-layer transaction**, so
a failed append rolls the mutation back and the chain can neither miss a
moderation action nor record one that did not happen. Non-admin
cross-user attempts are *not* audited (uniform 404 only), so an attacker
cannot populate the audit chain by probing ids. Owner access to their own
chats is never audited. Enforced by `server/routes/aiChat.ts` (route policy
+ audit emission), `server/storage/chat.ts` (storage guards) and
`shared/schema.ts` (validation); proven end-to-end against a real database
and audit chain by `server/routes/aiChat.ownership.integration.test.ts`.


### Chat share links (Task #532 decision, 2026-08-24)

Share tokens are unguessable bearer capabilities (UUIDv4). The two resolve
endpoints (`GET /api/chat/shared/:token`, `GET /api/shared/chat/:token`)
sit on the G1 public allowlist so a link can work outside a session at
all — the handler (`resolveSharedTokenForRead`) is the auth boundary and
**enforces the share's visibility flag**, which previously was stored but
never checked:

- **Public share** (`allowAnonymous` / `isPublic: true` at mint time):
  anyone with the link can read the conversation until it expires or is
  revoked. That is exactly what the sharer opted into.
- **Non-public share** (the default): the link resolves only for a
  signed-in session — *any* authenticated user given the link, not just
  the owner (org-internal link semantics). Anonymous callers get
  `401 { code: "SHARE_SIGNIN_REQUIRED" }`, never the content, and the
  refused read does not bump the access counter. Because the token is
  unguessable, telling its *holder* that sign-in is required discloses
  nothing to anyone who was never given the link. For an anonymous caller
  the 401 also wins over the 410 expiry response, so a private link's
  lifecycle is not disclosed outside a session.
- **Demo-portal caveat:** under the `AUTH_DISABLED`/`PORTAL_ONLY` bypass
  the synthetic user counts as signed in, so non-public links are readable
  there — consistent with that posture for the entire API. On-prem
  installs (no bypass) get the real enforcement.
- **`allowComments` was retired** as dead weight: no comments feature ever
  existed, so the mint endpoints no longer accept, persist, or return it
  (the DB column remains, unread and default 0, to avoid a destructive
  migration).

Every share is **revocable** (`DELETE /api/chat/shares/:id`) by its
sharer, the conversation owner, and admins; owners discover outstanding
links (tokens, visibility, expiry, access counts) via
`GET /api/chat/conversations/:id/shares`. Sharer/owner revocation is
self-service and unaudited like other owner actions; admin revocation of
someone else's share is chained (`chat_admin_share_revoked`) atomically
with the delete. Anyone else gets the uniform 404 — a share row's
existence is never confirmed.

## CSRF

Double-submit cookie pattern. The app issues a CSRF token on session create;
mutating routes (`POST`/`PUT`/`PATCH`/`DELETE`) require the token in the
`X-CSRF-Token` header. Read routes are not gated. The pattern survives
proxy hops because the cookie travels with the request.

## File upload safety

- Token-based PUT URLs with 15-minute TTL.
- **App-layer cap of 500 MB** enforced by `server/routes/uploads.ts`
  (override via `MAX_UPLOAD_BYTES`). Both the declared `Content-Length` and
  the actual streamed byte count are checked; oversized uploads are rejected
  with `413 { code: "UPLOAD_TOO_LARGE" }` before they reach the storage
  adapter. The proxy cap (`client_max_body_size 2g` above) is the outer
  guard; the app cap is the authoritative one.
- Content-type allowlist on the upload handler.
- Files are written to the storage adapter under a per-job UUID prefix; the
  original filename is stored as metadata, never used as a path component.

## Audit log

Every mutating route writes a row to `audit_log` with:

- `user_id` (or `null` for system actions like reaper)
- `action` (machine-readable string, e.g. `force_requeue_job`)
- `details` (JSON, includes the `terminal_reason`, IDs, etc.)
- `ip_address`, `user_agent`
- `created_at`

The 7-year retention requirement is the operator's responsibility — see
[operations.md §Audit log](./operations.md#audit-log) for the archive
procedure.

## Secrets handling

- Secrets never appear in code or images. They live only in `.env` on the
  host (`chmod 600`, owned by the user that runs `docker compose`).
- `SESSION_SECRET` rotation logs everyone out; do it during a maintenance
  window. There is no graceful key-rotation today.
- For HashiCorp Vault: render `.env` from Vault at deploy time using a
  systemd `EnvironmentFile=` template or `vault agent template`.

## Container hardening

- Multi-stage build; runtime image has no compilers, no `git`, no shell
  utilities beyond what `node:20-bookworm-slim` provides.
- Runs as non-root UID/GID 1001 (`vizshift:vizshift`).
- Only `/data/storage` is writable at runtime; everything else can be
  mounted read-only:

  ```yaml
  app:
    read_only: true
    tmpfs:
      - /tmp
    volumes:
      - storage-data:/data/storage  # the only writable mount
  ```

- `cap_drop: [ALL]` is safe to add — the app needs no Linux capabilities.

## HIPAA-aligned controls

VizShift is a migration tool — it does not, by design, ingest PHI. But the
QVD/QVW files it processes may contain field names, sample values, or full
extracts that are PHI under your interpretation. Treat the deployment
accordingly:

| HIPAA Safeguard       | Implementation                                                                    |
| --------------------- | --------------------------------------------------------------------------------- |
| Access control        | RBAC + audit log + (operator) SSO via identity-aware proxy                        |
| Audit controls        | `audit_log` table; archive per [operations.md](./operations.md#audit-log)         |
| Integrity controls    | DB constraints; SHA-256 checksum stored on each upload (`conversion_jobs.source_sha256`) |
| Transmission security | TLS at proxy; TLS to DB (operator); object-storage encryption at rest             |
| Workstation security  | Out of scope — corporate posture                                                  |
| Backup                | [backup-restore.md](./backup-restore.md)                                          |
| Disposal              | After the migration project ends, run `docker compose down -v` and securely wipe the storage volume |

Engage your privacy office to walk this matrix against your
business associate agreements before go-live.

## Vulnerability management

- **Image patching.** Rebuild on every `node:20-bookworm-slim` security
  update. The base image is patched roughly monthly. The release pipeline
  scans every published image with Trivy (HIGH+, fixed) before publish.
- **NPM dependencies.** `npm audit --omit=dev --audit-level=high` runs on
  every PR **and on a weekly schedule** (`.github/workflows/ci.yml` —
  advisories publish against idle trees, so pushes alone are not enough)
  and fails the build on HIGH or CRITICAL. The Go-Live Readiness page
  additionally measures this live (`dependency-audit` check) so sign-off
  never relies on a stale claim. Pin transitives via `overrides` in
  `package.json` when no direct upgrade path exists.
- **SAST.** Semgrep with `p/owasp-top-ten` and `p/typescript` rulesets
  runs on every PR; SARIF results feed GitHub code scanning. False
  positives are suppressed via `// nosemgrep:` line comments or
  `.semgrepignore` (PR-reviewed).
- **Container scan.** Trivy scans the production image on every PR
  (HIGH+, fixed); the release pipeline cosign-signs the image (keyless
  OIDC) and publishes a Syft SBOM (SPDX + CycloneDX) both as a release
  asset and as a cosign-attested attestation on the image.
- **Pen test cadence.** Recommended annual external test; VizShift does
  not perform any of its own runtime security validation.

Full pipeline runbook: [`./ci-cd.md`](./ci-cd.md).

## CSV export hardening (spreadsheet formula injection)

Excel and Google Sheets execute cell values that begin with `=`, `+`, `-`,
or `@` (including tab/CR-prefixed variants) as formulas, so hostile text
arriving from a source system — an app name, a driver error string, a
registry pattern — could execute on an analyst's machine when an exported
CSV is opened.

- Every CSV the product generates — server download routes, the scheduled
  chargeback artifact, and the browser-side "Export CSV" buttons — routes
  its dynamic cells through the single shared escaper
  (`shared/csv.ts` → `csvField()`): RFC 4180 quoting plus a leading
  apostrophe that neutralizes the six dangerous prefixes.
- A repo-wide guard test (`tests/csvExportGuard.test.ts`) enforces this: it
  fails when a file producing `text/csv` does not reach the shared helper
  (directly or via its builder module), and when a private CSV escaper
  definition reappears.
- XLSX exports write typed cells via the spreadsheet library — a separate
  mechanism, not string escaping.

## Application-layer hardening (Sprint #10)

Five layers of defense are wired into the Express pipeline and are
**always on**. None are optional; the operator tunes thresholds via
the env vars in [`./configuration.md`](./configuration.md#production-hardening-sprint-10)
but cannot disable them.

| Layer                | Implementation                              | What it stops                                                                |
| -------------------- | ------------------------------------------- | ---------------------------------------------------------------------------- |
| Per-request ID       | `server/middleware/requestId.ts`            | Log forging via newline-injected `X-Request-Id`; ties logs ↔ audit chain.    |
| Structured logging   | `server/middleware/logger.ts` (pino)        | Unparseable `console.log` lines; redacts `authorization`/`cookie` headers.   |
| Security headers     | `server/middleware/security.ts` (helmet)    | Clickjacking (`frame-ancestors 'none'`), MIME sniffing, mixed content, MITM. |
| Per-route rate limit | `server/middleware/rateLimit.ts`            | Credential-stuffing on `/api/auth/*`, brute force on `/api/admin/*`.         |
| Request timeout      | `server/middleware/timeout.ts`              | Slowloris / hung upstreams pinning Express workers.                          |

The CSP profile is **strict in production** and disabled in
development (Vite HMR requires inline `eval`). HSTS is preload-eligible
in production. Full table — including order of middleware, why the
order matters, and how to add a per-request nonce if a future feature
needs inline JS — lives in [`./operator-handoff.md`](./operator-handoff.md).

### Pre-deploy gate

Run `npx tsx scripts/preflight.ts` before every cutover. It executes
~10 self-contained checks (build, schema, audit chain, env, filesystem,
network) and exits 0/1/2 by worst result. See the production-readiness
doc for the full check list and CI wiring.
