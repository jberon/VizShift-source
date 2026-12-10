# Secrets Management

> **Conditional close — operator action required.** This doc closes
> assessment gap **G4** _only after_ the operator completes
> [operator-handoff §1.5](./operator-handoff.md#1-pre-go-live-checklist):
> set `SECRETS_PROVIDER=vault` and wire HashiCorp Vault via
> External-Secrets-Operator, **or** set `SECRETS_PROVIDER=cyberark`
> with the CyberArk credentials documented in §"CyberArk" below. With
> `SECRETS_PROVIDER=env` (the dev/CI default) the gap is **mitigated**
> (single chokepoint, rotation hook in place, `secret_rotated` audit
> row available) but **not closed** for compliance evidence — `.env`
> is not a secret manager. See
> [`docs/honesty-policy.md`](./honesty-policy.md).
>
> Pre-Task-#74 every secret was read directly from `process.env`. This
> was fine for `.env` installs but couldn't honor lease renewal,
> version pinning, or rotation callbacks. Task #74 introduces a
> `SecretsProvider` abstraction with three backends: **env** (default,
> today's behavior, now wrapped), **vault** (HashiCorp Vault KV-v2 +
> AppRole), and **cyberark** (production CCP REST + mTLS or Conjur
> REST + API-key, shipped by Task #160 on 2026-05-12 — closes
> assessment gap **G-ENT-04**).

## TL;DR

Pick a backend with `SECRETS_PROVIDER`:

```bash
# Default — read from process.env
SECRETS_PROVIDER=env

# HashiCorp Vault (KV-v2 + AppRole)
SECRETS_PROVIDER=vault
VAULT_ADDR=https://vault.example.internal:8200
VAULT_APPROLE_ROLE_ID=<role-id-from-vault-write-auth/approle/role/vizshift/role-id>
VAULT_APPROLE_SECRET_ID=<secret-id-from-vault-write-auth/approle/role/vizshift/secret-id>
VAULT_KV_MOUNT=secret           # default: secret
VAULT_KV_PREFIX=vizshift       # default: vizshift
VAULT_POLL_MS=60000             # default: 60_000

# CyberArk — pick a mode (see §"CyberArk" below for full env)
SECRETS_PROVIDER=cyberark
CYBERARK_MODE=ccp                      # or `conjur`
```

The provider is constructed once at boot. `bootSecrets()` reads the
configured secret names into an in-memory sync cache so existing
synchronous consumers (`server/middleware/gate.ts`,
`server/services/secretCrypto.ts`, `LocalKekProvider`) work
unchanged. Vault rotations refresh the cache + fire `onRotate`
callbacks.

## Architecture

```
                   ┌─────────────────────┐
                   │ SECRETS_PROVIDER=?  │
                   └──────────┬──────────┘
                              │
       ┌──────────────────────┼─────────────────────┐
       ▼                      ▼                     ▼
 ┌─────────────┐       ┌─────────────┐       ┌─────────────┐
 │ EnvProvider │       │  Vault KV-2 │       │  CyberArk   │
 │             │       │  + AppRole  │       │ CCP / Conjur│
 └──────┬──────┘       └──────┬──────┘       └──────┬──────┘
        │                     │                     │
        └─────────┬───────────┴─────────────────────┘
                  ▼
        ┌──────────────────┐
        │  bootSecrets()   │  ──►  in-memory sync cache
        │                  │       (read by gate, secretCrypto,
        │                  │        LocalKekProvider, …)
        └─────────┬────────┘
                  ▼
       ┌────────────────────────┐
       │ validateProductionSecrets │  ──►  refuses to boot in
       │                        │        production if entropy
       └────────────────────────┘        / defaults are wrong
```

## Boot validation (G9 + minimum entropy)

Moved from `server/index.ts` into the provider so the check holds
regardless of source. `validateProductionSecrets()` returns a list
of `{name, reason}` issues. The boot path logs each + `process.exit(1)`.

| Secret | Production rule |
|--------|-----------------|
| `SESSION_SECRET` | required, ≥ 32 chars |
| `SHARED_GATE_PASSWORD` | required, ≥ 12 chars, ≠ `vizshift` |
| `MSSQL_CONNECTION_STRING` | required only when `DB_PROVIDER=mssql` (enterprise mode); N/A for the default embedded SQLite provider |

Outside production all checks are skipped (dev/test installs use the
default `vizshift` gate password).

## HashiCorp Vault setup

### 1. Enable KV-v2 + AppRole on the Vault server

```bash
vault secrets enable -path=secret kv-v2
vault auth enable approle
```

### 2. Define a policy

`policies/vizshift.hcl`:

```hcl
path "secret/data/vizshift/*" {
  capabilities = ["read"]
}
path "secret/metadata/vizshift/*" {
  capabilities = ["read", "list"]
}
```

```bash
vault policy write vizshift policies/vizshift.hcl
```

### 3. Create the AppRole

```bash
vault write auth/approle/role/vizshift \
    token_policies=vizshift \
    token_ttl=1h \
    token_max_ttl=4h
ROLE_ID=$(vault read -field=role_id auth/approle/role/vizshift/role-id)
SECRET_ID=$(vault write -field=secret_id -f auth/approle/role/vizshift/secret-id)
```

Inject `ROLE_ID` and `SECRET_ID` into the VizShift environment via
your deployment system (systemd `EnvironmentFile=`, Kubernetes
`Secret`, etc.). The `SECRET_ID` should itself be rotated on the
Vault side per your IAM cadence — re-emit and restart the
VizShift process.

### 4. Write the application secrets

VizShift expects each secret stored as `{ value: "<the secret>" }`
under `<prefix>/<NAME>`:

```bash
vault kv put secret/vizshift/SESSION_SECRET value="$(openssl rand -hex 64)"
vault kv put secret/vizshift/SHARED_GATE_PASSWORD value="<≥12 chars>"
vault kv put secret/vizshift/MSSQL_CONNECTION_STRING value="Server=…;Database=…;User Id=…;Password=…;Encrypt=true"
vault kv put secret/vizshift/OPENAI_API_KEY value="sk-…"
# Optional, only if used:
vault kv put secret/vizshift/OIDC_CLIENT_SECRET value="…"
vault kv put secret/vizshift/SAML_PRIVATE_KEY value="-----BEGIN PRIVATE KEY-----…"
vault kv put secret/vizshift/AZURE_CLIENT_SECRET value="…"     # KEK provider Azure
vault kv put secret/vizshift/THALES_API_TOKEN   value="…"      # KEK provider Thales
vault kv put secret/vizshift/S3_SECRET_ACCESS_KEY value="…"
```

### 5. Boot VizShift

The provider auto-logs in on first read. `bootSecrets()` populates
the sync cache for every name listed in `SECRET_NAMES`
(`server/index.ts`). `validateProductionSecrets()` then enforces
the production rules above before the HTTP listener binds.

## Lease renewal + rotation callbacks

- **AppRole token TTL**: re-login at 50% of `lease_duration`
  (configurable via `reloginAtFraction`).
- **Subscribed secrets** (`onRotate(name, cb)`): the provider polls
  every `VAULT_POLL_MS` (default 60 s) and re-reads the KV path. When
  the metadata `version` changes it dispatches every registered
  callback and writes an `appendAuditLog({action: "secret_rotated"})`
  row into the SHA-256 hash chain.
- **Sync cache**: `bootSecrets()` registers a default callback that
  mirrors rotations into the in-memory cache so
  `getSecretSync("SESSION_SECRET")` returns the fresh value without
  a process restart.

## Rotating `SESSION_SECRET`

`SESSION_SECRET` is special: every encrypted-at-rest helper that
keys off it (`secretCrypto.ts` for `app_settings.openai.apiKey`, the
`LocalKekProvider` for envelope-encrypted blobs, the
audit-chain HMAC indirectly through derived crypto) must be
considered when rotating. The recommended **end-to-end** rotation
sequence is:

1. **Pre-flight** — verify Vault is reachable, the new value is
   ≥ 32 chars, and `MIGRATIONS_POLICY.md` doesn't have an unfinished
   schema change.
2. **Re-wrap envelope KEKs** — if `KEK_PROVIDER=local`, run
   `npx tsx scripts/rotate-kek.ts` BEFORE rotating `SESSION_SECRET`.
   That script re-wraps every blob's DEK under the
   currently-derived KEK; after `SESSION_SECRET` rotates, future
   reads will derive a different KEK from the new SESSION_SECRET +
   `KEK_LOCAL_VERSION`. (For `KEK_PROVIDER=azure|thales` this step
   is unnecessary because the KEK is HSM-managed.)
3. **Re-encrypt `app_settings`** — `secretCrypto` derives its key
   from `SESSION_SECRET`, so encrypted rows (e.g. the stored OpenAI
   API key) must be re-wrapped under the new secret with
   `scripts/rotate-app-secret.ts` (Task #416):

   ```bash
   # Preview — classifies every row, writes nothing
   SESSION_SECRET_OLD=<current> SESSION_SECRET=<new> \
     npx tsx scripts/rotate-app-secret.ts --dry-run

   # Real run — re-wraps rows + appends a `secret_rotated` audit row
   # (details.op: "app_settings_rewrap") to the hash chain
   SESSION_SECRET_OLD=<current> SESSION_SECRET=<new> \
     npx tsx scripts/rotate-app-secret.ts
   ```

   Both secrets travel via environment variables only — never CLI
   arguments (argv leaks into `ps` output and shell history). Exit
   codes: `0` success (`plaintextOrForeign` rows are **normal** —
   some settings are stored unencrypted by design), `1` any row is
   unreadable under BOTH secrets (fix before swapping in Vault; that
   row would otherwise be lost) or the audit row could not be
   appended, `5` bad invocation. The script is idempotent: rows
   already under the NEW secret count as `alreadyCurrent`, so a
   rerun after a partial failure only touches what is left, and
   rerunning after an audit-append failure retries the audit as a
   no-op rewrap. `--limit=N` bounds a canary batch.
4. **Audit chain** — the SHA-256 chain itself is keyless (it hashes
   plain row content), so rotation is **not** required for chain
   integrity. Document the rotation in the chain by writing a
   `secret_rotated` audit row before swapping.
5. **Swap in Vault** — `vault kv put secret/vizshift/SESSION_SECRET
   value=…`. The next `VAULT_POLL_MS` cycle (≤ 60 s) detects the
   version change, mirrors it into the sync cache, and re-derives
   subsidiary keys.
6. **Bounce sessions** — existing browser sessions remain valid
   (cookie was signed with the old secret) for `maxAge` (24 h) but
   any restart will invalidate them. For a hard cutover, restart
   the API tier and instruct users to re-login.

## CyberArk

Production CyberArk integration ships in
`server/services/secrets/provider.ts → CyberArkProvider` (Task #160,
2026-05-12 — closes G-ENT-04). Pick a mode with `CYBERARK_MODE`:

**`ccp`** (default — CyberArk Central Credential Provider):

```bash
SECRETS_PROVIDER=cyberark
CYBERARK_MODE=ccp
CYBERARK_CCP_URL=https://ccp.example.internal
CYBERARK_CCP_APP_ID=vizshift
CYBERARK_CCP_SAFE=vizshift-prod
CYBERARK_CCP_OBJECT_PREFIX=             # optional, prepended to secret name
CYBERARK_CCP_CLIENT_CERT_PATH=/etc/vizshift/ccp/client.crt
CYBERARK_CCP_CLIENT_KEY_PATH=/etc/vizshift/ccp/client.key
CYBERARK_CCP_CA_PATH=/etc/vizshift/ccp/ca.crt   # optional
```

The provider reads the cert/key/CA from disk on first use, builds an
undici Agent with mTLS, and issues
`GET /AIMWebService/api/Accounts?AppID=&Safe=&Object=`. The
`Version` field on the response drives rotation detection.

**`conjur`** (Conjur Cloud / Conjur Enterprise):

```bash
SECRETS_PROVIDER=cyberark
CYBERARK_MODE=conjur
CYBERARK_CONJUR_URL=https://conjur.example.internal
CYBERARK_CONJUR_ACCOUNT=example
CYBERARK_CONJUR_HOST_ID=host/vizshift-app
CYBERARK_CONJUR_API_KEY=<api-key-from-conjur-policy-load>
CYBERARK_CONJUR_VARIABLE_PREFIX=vizshift/      # optional
```

The provider does
`POST /authn/<account>/<host-id>/authenticate` (body = API key,
`Accept: base64`) for a token, caches it for 7 minutes (token TTL is
8), then issues
`GET /secrets/<account>/variable/<urlencoded-id>` with
`Authorization: Token token="<b64>"`. Conjur doesn't return a
version on `secrets`, so the provider hashes the value to detect
rotation.

**Common knobs.** `CYBERARK_POLL_MS` (default 60_000) tunes the
rotation-detection cadence. The provider mirrors the VaultProvider
shape: `secret_rotated` audit row on dispatch, `onRotate(name, cb)`
for in-process consumers, `EnvProvider` fallback in dev/CI when
config is incomplete, and **fail-closed in `NODE_ENV=production`**
(constructor throws on missing config). Conformance tests at
`server/services/secrets/provider.test.ts → describe("CyberArkProvider")`.

## Audit actions

Migration `0021_secret_rotated_audit.sql` extends
`audit_logs_action_chk` with:

| action | when |
|--------|------|
| `secret_rotated` | VaultProvider observes a KV-v2 version change for any subscribed secret |

The hash chain anchor means a stolen Vault token with KV write
access can rotate a secret, but the rotation is recorded
tamper-evidently in the same chain that protects every other
privileged action.

## Break-glass

If Vault is unreachable at boot:

- `bootSecrets()` logs the error and falls through to `process.env`
  for any secret that has an env value set. This is intentional —
  it lets an operator restart against `.env` while Vault is being
  recovered.
- For a clean fail-closed posture in production, set
  `SECRETS_PROVIDER=vault` and **do not** set the secret env vars.
  Boot will fail validation and `process.exit(1)` rather than
  silently falling back.

## Requirement reinterpretations (intentional)

Two task-spec items were intentionally reinterpreted; both are
documented here so the reinterpretation is auditable.

1. **"Lease-based renewal" → KV-version polling + AppRole token
   re-login.** HashiCorp Vault's KV-v2 secrets are long-lived values
   (no per-secret TTL); only the AppRole **token** carries a lease.
   `VaultProvider` therefore (a) re-logs in via AppRole at 50% of the
   token's `lease_duration` (so we never present an expired token to
   Vault), and (b) polls every subscribed secret's KV metadata every
   `VAULT_POLL_MS` (default 60s), dispatching `onRotate` callbacks
   when the version increments. This is the operationally correct
   pattern for KV-v2 — true per-secret leases only apply to Vault
   *dynamic* secrets (e.g. DB credentials with TTL leases), which
   is listed under "Out of scope" below as a future opportunity.

**Operational addendum — Express session signing cutover.**
`express-session` captures `SESSION_SECRET` at middleware setup
time (one-time read in `server/middleware/auth.ts`) and does NOT
re-read it on subsequent requests. After a SESSION_SECRET rotation,
the in-flight session-cookie HMAC therefore continues to use the
PREVIOUS value until the API process restarts. Operators MUST
follow the rotation playbook with a rolling restart of the API
fleet so existing cookies are re-signed under the new value;
`secretCrypto` and `LocalKekProvider` re-derive automatically on
the next call (no restart needed for those), but session signing
is the one path that requires a process bounce. This is a
deliberate trade-off — adding hot-swap to express-session would
require a fork and is rejected for that reason.

2. **"SESSION_SECRET rotation re-MAC of audit chain" not applicable.**
   The audit chain is a SHA-256 hash chain (keyless); each row's
   hash is `SHA-256(prev_hash || row_payload)`. There is no MAC key
   to rotate, so a SESSION_SECRET rotation does NOT require
   re-anchoring the chain. What rotation DOES require is fresh
   derivation of the subsidiary keys derived from SESSION_SECRET
   (`secretCrypto`'s AES-256-GCM key for `app_settings.openai.apiKey`
   and `LocalKekProvider`'s envelope-encryption KEK). Both of those
   re-derive automatically — `secretCrypto` reads `getSecretSync`
   on every encrypt/decrypt, and `LocalKekProvider` subscribes to
   `onRotate("SESSION_SECRET", ...)` plus re-reads on every
   `deriveKey()` call. The end-to-end rotation playbook above
   covers both paths.

## Out of scope

- Migrating user passwords (local Passport accounts) to Vault — they
  stay scrypt-hashed in `users.password`. The break-glass path is the
  only reason to keep them.
- Vault HA topology (operator's responsibility).
- Per-secret leases — Vault dynamic secrets (DB credentials with
  TTL-bound leases) are a future opportunity. Today every VizShift
  secret is a long-lived KV value; renewal is at the AppRole-token
  level only.
