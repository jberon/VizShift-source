# Single Sign-On (OIDC + SAML 2.0)

VizShift supports two SSO protocols as **peers** — pick whichever your IdP
speaks (or enable both):

- **OpenID Connect (OIDC)** — preferred for modern IdPs (Entra ID, Okta,
  Auth0, Keycloak, Ping, Cognito, ADFS 4.0+).
  See [§OIDC](#single-sign-on-oidc) below.
- **SAML 2.0** — required for legacy ADFS, Cerner Millennium IDS, and
  some Epic Hyperdrive deployments.
  See [§SAML 2.0 (Sprint #11)](#saml-20-sprint-11) below.

Both share one role-mapping + JIT-provisioning code path
(`server/auth/oidc.ts::resolveRoleFromClaims` / `provisionUserFromOidc`),
so the operational contract — "removing a user from a mapped IdP group
downgrades them on next sign-in" — is identical for either protocol.

> **Scope.** SSO, and the local username/password login it augments, apply
> only to **enterprise installs (`DB_PROVIDER=mssql`)**. The default
> local/sqlite mode has authentication disabled entirely (synthetic local
> admin, no sign-in), so nothing in this document applies there.

SSO is **opt-in**: on an enterprise install, when neither `OIDC_ISSUER_URL`
nor `SAML_ENTRY_POINT` is set, the app runs with local username/password
only, exactly as before.

When enabled, local login **stays available** as a break-glass path for
incident response (e.g. when the IdP is down, when a fresh tenant is being
configured, when the bootstrap admin must rotate keys). Once SSO is proven,
an admin can turn the local password form off from **Admin → Users → Auth
settings** (`PUT /api/admin/auth-settings`, Task #292). Three fail-safes
prevent a lockout:

1. The disabling admin must themselves be **signed in via SSO** (proof the
   IdP path works end-to-end) — a password-signed-in admin gets a 409
   `SSO_SIGN_IN_REQUIRED`.
2. The toggle refuses (409 `NO_SSO_READY`) unless at least one of
   `isOidcReady()` / `isSamlReady()` is true, and if SSO config later drifts
   away (env vars removed, cert expired at boot) the resolver **force-enables
   local login** with a loud warning rather than leaving zero sign-in paths.
3. `LOCAL_AUTH_ENABLED=true` in `.env` is the break-glass env override: it
   forces the local form back on regardless of the DB setting (set it,
   restart, sign in locally, fix SSO, remove it). Every toggle change writes
   an `auth_settings_changed` row to the tamper-evident audit chain.

---

# Single Sign-On (OIDC)

## Architecture in one diagram

```
   Browser                VizShift               IdP (Entra/ADFS/Okta)
      │                       │                          │
      │  GET /api/auth/       │                          │
      │      oidc/login       │                          │
      ├──────────────────────▶│  302 to authorize URL    │
      │                       ├─────────────────────────▶│
      │                       │                          │
      │  302 callback?code=…  │                          │
      │◀──────────────────────┼──────────────────────────┤
      │                       │                          │
      │  GET /api/auth/       │                          │
      │      oidc/callback?…  │                          │
      ├──────────────────────▶│  exchange code → tokens  │
      │                       ├─────────────────────────▶│
      │                       │  ID token + userinfo     │
      │                       │◀─────────────────────────┤
      │                       │                          │
      │                       │  JIT provision user      │
      │                       │  + map claims to role    │
      │                       │  + req.login(session)    │
      │  302 /                │                          │
      │◀──────────────────────│                          │
```

---

## What you get

- **Authorization Code flow** with PKCE-capable IdPs (handled by the underlying
  `passport-openidconnect` strategy).
- **Just-in-time user provisioning.** The first time someone signs in, a
  local `users` row is created automatically. The local password is
  randomized to a value nobody knows; it can never be used to log in.
- **Group/role claim mapping** to VizShift roles (`admin`, `analyst`,
  `viewer`). On every sign-in the role is recomputed from the live IdP
  claim, so removing a user from a group reduces their privileges on
  next login. Drift between the DB and the IdP is logged.
- **Audit chain integration.** Every SSO sign-in writes an audit row tagged
  with the resolved username, captured by the Sprint #9 hash chain.

---

## Configuration

All settings are environment variables. Names of variables and defaults are
authoritative in `.env.example` and `server/auth/oidc.ts`. Values shown below
are examples — substitute your tenant's real values.

| Variable | Required | Effect |
|---|---|---|
| `OIDC_ISSUER_URL` | yes (gate) | If set, SSO is enabled; if unset, local-only. |
| `OIDC_CLIENT_ID` | yes | OIDC client ID registered with the IdP. |
| `OIDC_CLIENT_SECRET` | yes | Confidential-client secret. **Treat as a secret** (vault / Docker secret / encrypted env injection). |
| `OIDC_CALLBACK_URL` | yes | Public absolute URL of the VizShift callback. **Must be registered as a Redirect URI in the IdP.** |
| `OIDC_SCOPE` | no | Space-separated; default `openid profile email`. |
| `OIDC_AUTHORIZATION_URL` | no | Override only if the IdP doesn't follow the standard discovery layout. |
| `OIDC_TOKEN_URL` | no | Same. |
| `OIDC_USERINFO_URL` | no | Same. |
| `OIDC_ROLES_CLAIM` | no | Claim name carrying group membership. Default `groups`. |
| `OIDC_ROLE_MAP_<group>` | no | One per group: value is `admin`, `analyst`, or `viewer`. |
| `OIDC_DEFAULT_ROLE` | no | Role assigned when no mapped group matches. Default `viewer`. |

### Highest-privilege wins

When a user belongs to multiple mapped groups, the **highest** role applies.
Example: `qsh-admins → admin` and `qsh-viewers → viewer`; a user in both
groups becomes `admin`. This matches typical RBAC intuition.

### Provisioning rules

- **Username** = `profile.username` if the IdP supplies one, else the email,
  else `oidc:<sub>`. Once chosen, it is the durable join key — do not rename.
- **Email** = first email from the userinfo response (nullable).
- **Department** = not auto-populated; can be set manually by an admin.
- **Password** = a 64-byte random hex string, hashed with scrypt. Local
  login is therefore impossible for SSO-provisioned accounts.

---

## Worked example: Microsoft Entra ID

1. **App Registration** in Azure Portal → Microsoft Entra ID:
   - *Redirect URI (Web)*: `https://vizshift.example.internal/api/auth/oidc/callback`
   - *Implicit grant*: leave **off** (we use the auth code flow).
   - *Token configuration → Add groups claim*: select *Security groups*, emit
     as **Group ID** (default) or **sAMAccountName** if you prefer name-based mapping.
2. **Certificates & secrets** → New client secret. Copy the **Value**
   (not the ID); store in your secret manager.
3. **API permissions** → add `openid`, `profile`, `email`. Grant admin consent.
4. Note your **tenant ID** from Azure AD overview.
5. In `/etc/vizshift/.env`:

```ini
OIDC_ISSUER_URL=https://login.microsoftonline.com/<tenant-id>/v2.0
OIDC_CLIENT_ID=<application-(client)-id>
OIDC_CLIENT_SECRET=<the-secret-value>
OIDC_CALLBACK_URL=https://vizshift.example.internal/api/auth/oidc/callback
OIDC_SCOPE=openid profile email

# If you emitted Group IDs, use the GUIDs as keys:
OIDC_ROLES_CLAIM=groups
OIDC_ROLE_MAP_a1b2c3d4-1111-2222-3333-444455556666=admin
OIDC_ROLE_MAP_b2c3d4e5-aaaa-bbbb-cccc-ddddeeeeffff=analyst
OIDC_DEFAULT_ROLE=viewer
```

6. Restart the app: `docker compose restart web` (and any external worker
   containers, if you run them).

---

## Worked example: ADFS

Configure the relying-party trust as an **OpenID Connect** application
(ADFS 4.0+ on Server 2019+ supports this natively):

```ini
OIDC_ISSUER_URL=https://adfs.example.internal/adfs
OIDC_AUTHORIZATION_URL=https://adfs.example.internal/adfs/oauth2/authorize
OIDC_TOKEN_URL=https://adfs.example.internal/adfs/oauth2/token
OIDC_USERINFO_URL=https://adfs.example.internal/adfs/userinfo
OIDC_CLIENT_ID=vizshift
OIDC_CLIENT_SECRET=<provisioned-secret>
OIDC_CALLBACK_URL=https://vizshift.example.internal/api/auth/oidc/callback
OIDC_ROLES_CLAIM=role            # or `groups`, depending on your claims rules
OIDC_ROLE_MAP_VizShift-Admins=admin
OIDC_ROLE_MAP_VizShift-Migrators=analyst
OIDC_DEFAULT_ROLE=viewer
```

Add the `groups`/`role` claim emission rule in the ADFS claim issuance policy.

---

## Operating SSO

### Sign-in flow

End users hit any URL on the app. If they don't have a session, the
global 401 interceptor in `client/src/lib/queryClient.ts` redirects them
to `/login?returnTo=<their-original-path>`. The `/login` page
(`client/src/pages/Login.tsx`) renders outside the authenticated app
shell and shows:

- A local **username + password** form posting to `/api/auth/login`.
- **Sign in with SSO** buttons for OIDC and/or SAML — but **only when
  the protocol is fully configured**. The page calls
  `GET /api/auth/sso-providers`, which returns
  `{ local: true, oidc: <bool>, saml: <bool> }`. The boolean is `true`
  ONLY when **all** required env vars for that protocol are present
  (validated by `isOidcReady()` / `isSamlReady()` in `server/auth/`).
  Partial configuration → button hidden, no broken UX.

Clicking the SSO button hits `/api/auth/oidc/login` (or
`/api/auth/saml/login`). The server sanitizes `returnTo` and propagates
it through the IdP round-trip:

- **OIDC** stashes the sanitized value in `req.session.ssoReturnTo`. The
  OIDC `state` parameter is reserved for CSRF by `passport-openidconnect`
  and is **not** reused for `returnTo`.
- **SAML** sets `RelayState` on the AuthnRequest; the IdP echoes it back
  on the ACS POST and the callback re-sanitizes before redirecting.

`sanitizeReturnTo()` (exported from `server/auth/oidc.ts`, reused by
`saml.ts`) rejects anything that isn't a same-origin path: protocol-
relative URLs (`//evil.com`), absolute URLs (`https://evil.com`), and
any `/login*` path (loop prevention). Bad input collapses to `/`.

After the IdP round-trip and `req.login(...)`, the user lands on the
sanitized `returnTo` (or `/` if none was set). There is nothing to
install on the client.

### Local account creation (no self-registration)

Open self-registration is removed at the code level (Task #279) — there is no
`/api/auth/register` route to restrict. On an enterprise install, local
accounts are created only by:

1. **First-run bootstrap** (`/setup`) while zero users exist (enterprise
   `DB_PROVIDER=mssql` only — local/sqlite mode has no accounts and no
   `/setup` screen),
2. **Admin invite links** (Admin → Users & Invitations): one-time,
   7-day-expiry links carrying a pre-assigned role, or
3. **SSO JIT provisioning** on first OIDC/SAML sign-in.

Nothing to enforce at the reverse proxy; users without an account must be
invited by an admin or onboarded via SSO.

### Break-glass

Keep at least **one** local admin account, password rotated quarterly, stored
in your privileged-access vault. Procedure for IdP outage:
1. Reach the app via the local-only login form. If local login was disabled
   via the admin toggle, set `LOCAL_AUTH_ENABLED=true` in `.env` and restart —
   this env override forces the local form back on (Task #292).
2. Resolve the upstream IdP issue.
3. Rotate the break-glass password; remove `LOCAL_AUTH_ENABLED` again if you
   set it (the DB toggle takes back over).
4. Add an audit note via `POST /api/admin/audit/...` (see audit-integrity.md).

### Removing a user

- **Recommended**: remove the user from the mapped IdP group. They retain
  their local row but their next sign-in is denied (or downgraded to
  `OIDC_DEFAULT_ROLE`).
- For an immediate hard-revoke, also delete the row in `users` and any
  active session in the `session` table.

### Rotating the client secret

1. Issue a new secret in the IdP (do not delete the old one yet).
2. Update `OIDC_CLIENT_SECRET` in `.env`.
3. `docker compose restart web` and any external worker containers.
4. Confirm sign-in works.
5. Revoke the old secret in the IdP.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `OIDC setup skipped: …` log line at boot | `OIDC_ISSUER_URL` set but a required var is missing, or `passport-openidconnect` is not installed | Set the missing var; install the package; restart. Local login still works. |
| Browser receives `?sso_error=1` redirect | IdP returned no user (consent denied, claims rejected, etc.) | Check IdP-side audit log; verify scopes and consent. |
| Sign-in succeeds but role is always `viewer` | `OIDC_ROLES_CLAIM` doesn't match your IdP's actual claim name, or `OIDC_ROLE_MAP_*` keys don't match the values the IdP emits | Inspect the userinfo response; align casing exactly. |
| `redirect_uri_mismatch` | The IdP-registered Redirect URI doesn't match `OIDC_CALLBACK_URL` byte-for-byte (scheme, host, path, trailing slash) | Re-register the URI in the IdP. |

---

## Security notes

- Keep `OIDC_CLIENT_SECRET` out of source control and chat windows. Use a
  secret store (HashiCorp Vault, Azure Key Vault, Docker secrets) and inject
  at runtime.
- TLS is **required** for the callback URL in production — many IdPs reject
  non-HTTPS Redirect URIs outright.
- Audit chain rows produced by SSO sign-ins capture the `username` field.
  Combine with `docs/audit-integrity.md` to get a tamper-evident,
  user-attributed activity log.

---

# SAML 2.0 (Sprint #11)

OIDC is the preferred protocol — but several healthcare IdPs (older ADFS,
Cerner Millennium IDS, some Epic Hyperdrive deployments) only speak SAML
2.0. VizShift supports SAML as a *peer* of OIDC, not a replacement: you
can enable one, the other, or both. Local username/password remains the
break-glass path either way.

## Quick comparison

| Aspect | OIDC | SAML 2.0 |
|---|---|---|
| Token format | JWT | XML assertion |
| Browser binding | Redirect | POST (form-post) for ACS |
| Best for | New deployments, Entra ID, Okta, Auth0 | Legacy ADFS, Cerner, on-prem PingFederate |
| VizShift module | `server/auth/oidc.ts` | `server/auth/saml.ts` |
| Login URL | `/api/auth/oidc/login` | `/api/auth/saml/login` |
| Callback | `/api/auth/oidc/callback` (GET) | `/api/auth/saml/callback` (POST) |

Role mapping, JIT provisioning, and the "role re-syncs on every login"
contract are **identical** across both — they share the same helpers in
`oidc.ts` (`resolveRoleFromClaims`, `provisionUserFromOidc`).

## Configuration

Set `SAML_ENTRY_POINT` to enable. The boot sequence will skip SAML setup
silently if the variable is unset (you'll see no log line either way).

```bash
# IdP-side single sign-on URL (where we redirect/POST the AuthnRequest)
SAML_ENTRY_POINT=https://adfs.example.org/adfs/ls

# Our SP entity ID — must match exactly what the IdP has registered
SAML_ISSUER=https://vizshift.example.org

# ACS URL — the IdP form-POSTs the SAMLResponse here. Byte-for-byte
# identical to what's registered in the IdP. TLS required in production.
SAML_CALLBACK_URL=https://vizshift.example.org/api/auth/saml/callback

# IdP's signing certificate (PEM). Use the public cert ONLY — never the key.
# Multi-line via $'...\n...' or a heredoc; or load from /etc/vizshift/idp.cer.
SAML_IDP_CERT="-----BEGIN CERTIFICATE-----
MIIB...
-----END CERTIFICATE-----"

# Optional: SP private key + cert for signed AuthnRequests / encrypted
# assertions. Only set these if your IdP requires assertion encryption.
# SAML_PRIVATE_KEY=...
# SAML_DECRYPTION_PVK=...

# Attribute carrying group membership. Differs by IdP:
#   Entra ID:  http://schemas.microsoft.com/ws/2008/06/identity/claims/role
#   ADFS:      http://schemas.xmlsoap.org/claims/Group
#   Okta:      groups
SAML_ROLES_ATTRIBUTE=groups

# Group → role mapping. Same shape as OIDC.
SAML_ROLE_MAP_vizshift-admins=admin
SAML_ROLE_MAP_vizshift-analysts=analyst
SAML_ROLE_MAP_vizshift-viewers=viewer
SAML_DEFAULT_ROLE=viewer

# Signature algorithm — sha256 default. We DO NOT honor sha1 even if set
# (it is rejected by modern healthcare IdPs and most attack surface
# guidance). To use sha512, set explicitly.
# SAML_SIGNATURE_ALGORITHM=sha256

# Whether assertions must be signed (default true). Only set false if your
# IdP signs the *response* envelope but not the assertion itself, AND you
# accept the security implication. Don't disable this for ADFS or Entra ID.
# SAML_WANT_ASSERTIONS_SIGNED=true
```

## IdP-side setup (high level)

1. Register a new Relying Party / Application with:
   - **Entity ID** = `SAML_ISSUER`
   - **ACS URL** = `SAML_CALLBACK_URL`, binding = `urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST`
   - **NameID format** = `emailAddress` (preferred) or `unspecified`
2. Configure claim release: `groups` (or your chosen attribute name) and
   ideally `email`/`mail` and `displayName`.
3. Export the IdP signing certificate; paste into `SAML_IDP_CERT`.
4. (Optional) If the IdP requires signed AuthnRequests, generate an SP
   keypair (`openssl req -x509 -nodes -newkey rsa:2048 -days 365`) and
   set `SAML_PRIVATE_KEY` / `SAML_DECRYPTION_PVK`. Upload the public cert
   to the IdP.

## Multi-instance deployments

`passport-saml` stores `InResponseTo` request IDs to prevent replay.
Behind a load balancer, an AuthnRequest issued by instance A may be
answered to instance B; if each instance only knows its own IDs the
response is rejected as unknown.

**Sprint #13 fix — built in.** VizShift ships a SQL Server-backed
`CacheProvider` (`server/auth/samlCacheProvider.ts`, table
`saml_request_cache`; the class name `PostgresSamlCacheProvider` is
retained only for backward compatibility with existing call sites — the
storage backend is SQL Server). Multi-instance SAML is an enterprise
(`DB_PROVIDER=mssql`) topology; every VizShift instance reads/writes the
same cache, so any node can validate any AuthnRequest regardless of which
node issued it.

**Implication:** sticky sessions are now **OPTIONAL**, not required.
A round-robin load balancer is sufficient. Sticky sessions remain a
valid hardening choice (slightly fewer DB writes) but are no longer a
correctness requirement.

The `requestIdExpirationPeriodMs` is set to 8 hours to match the
upstream default. A periodic sweep keeps the table bounded; no manual
maintenance is required.

### When you DO still want sticky sessions (reference)

For an F5 / nginx target, enable session affinity on the
VizShift virtual server. **You can scope affinity to the SAML callback
path only** — the rest of the app uses cookie-backed sessions and is
already location-independent.

**nginx (`upstream` + `ip_hash`, narrowest acceptable scope):**

```nginx
upstream vizshift_saml {
    ip_hash;                          # sticky by client IP
    server vizshift-1.internal:5000;
    server vizshift-2.internal:5000;
}

upstream vizshift_app {
    server vizshift-1.internal:5000;
    server vizshift-2.internal:5000;
}

server {
    # Affinity ONLY for the SSO handshake. Everything else round-robins.
    location ~ ^/api/auth/saml/ {
        proxy_pass http://vizshift_saml;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        proxy_pass http://vizshift_app;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

**F5 BIG-IP**: enable a *Source Address Affinity* persistence profile on
the SAML virtual server (or the SAML iRule path) with a 5-minute timeout.

## Troubleshooting (SAML-specific)

| Symptom | Cause | Fix |
|---|---|---|
| `SAML setup skipped: …` log line at boot | `SAML_ENTRY_POINT` set but a required var missing, or `passport-saml` not installed | Set the missing var; install the package; restart |
| `InResponseTo is not valid` | Multi-instance deployment without sticky sessions | Enable LB stickiness or implement a shared CacheProvider |
| `Invalid signature` | Wrong cert in `SAML_IDP_CERT`, or IdP rotated and you didn't | Re-export the IdP signing cert and update |
| User signs in but role is always `viewer` | `SAML_ROLES_ATTRIBUTE` doesn't match what the IdP releases | Inspect the SAMLResponse XML; align attribute name (often a long URI for ADFS/Entra) |
| `SAML profile missing nameID/email/username` 500 | IdP released no usable identifier | Add `email` or `mail` to the claim release configuration |

## Removing a SAML user

Identical contract to OIDC: remove the user from the mapped IdP group.
On their next sign-in, `provisionUserFromOidc` re-resolves their role to
the default (`viewer`) and `storage.updateUserRole` syncs it. Hard
deletes go through the standard admin flow in VizShift.
