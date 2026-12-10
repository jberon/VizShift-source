/**
 * SSO buttons must hide when `isOidcReady()` / `isSamlReady()` return
 * false (server/auth/oidc.ts, saml.ts) — the readiness check is what
 * the /api/auth/sso-providers endpoint reports.
 *
 * This spec asserts the "providers off" half of the contract because
 * the dev environment has no OIDC/SAML env vars. The "providers on"
 * half is left to a follow-up that wires a stub IdP — flipping env
 * vars mid-process doesn't reliably re-evaluate the readiness gates
 * without a server restart, which Playwright cannot orchestrate from
 * a spec.
 */
import { expect, test } from "@playwright/test";

test("SSO buttons hidden when no SSO providers configured", async ({ page, request }) => {
  const probe = await request.get("/api/auth/sso-providers");
  expect(probe.ok()).toBeTruthy();
  const providers = (await probe.json()) as { local: boolean; oidc: boolean; saml: boolean };

  await page.goto("/login");
  await expect(page.getByTestId("page-login")).toBeVisible();

  if (!providers.oidc && !providers.saml) {
    await expect(page.getByTestId("group-sso")).toHaveCount(0);
    await expect(page.getByTestId("button-sso-oidc")).toHaveCount(0);
    await expect(page.getByTestId("button-sso-saml")).toHaveCount(0);
    await expect(page.getByTestId("form-local-login")).toBeVisible();
  } else {
    if (providers.oidc) await expect(page.getByTestId("button-sso-oidc")).toBeVisible();
    if (providers.saml) await expect(page.getByTestId("button-sso-saml")).toBeVisible();
  }
});
