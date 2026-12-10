import { describe, it, expect } from "vitest";
import {
  FABRIC_AUTH_MODES,
  FABRIC_AUTH_MODE_HELP,
  FABRIC_AUTH_MODE_LABELS,
  CERTIFICATE_EXPIRY_WARNING_DAYS,
  classifyCertificateExpiry,
  fabricSignInBlocker,
  normalizeFabricAuthMode,
} from "./fabricProbeAuth";

describe("normalizeFabricAuthMode", () => {
  it("reads absent/unknown modes as legacy client_secret", () => {
    expect(normalizeFabricAuthMode(undefined)).toBe("client_secret");
    expect(normalizeFabricAuthMode(null)).toBe("client_secret");
    expect(normalizeFabricAuthMode("")).toBe("client_secret");
    expect(normalizeFabricAuthMode("bogus")).toBe("client_secret");
    expect(normalizeFabricAuthMode(42)).toBe("client_secret");
  });
  it("passes through every declared mode", () => {
    for (const m of FABRIC_AUTH_MODES) {
      expect(normalizeFabricAuthMode(m)).toBe(m);
    }
  });
});

describe("fabricSignInBlocker", () => {
  it("client_secret (incl. legacy rows without authMode): blocks only on missing tenantId", () => {
    expect(fabricSignInBlocker({ tenantId: "tid" })).toBeNull();
    expect(fabricSignInBlocker({})?.code).toBe("MISSING_TENANT_ID");
    expect(fabricSignInBlocker({ tenantId: "   " })?.code).toBe("MISSING_TENANT_ID");
    expect(
      fabricSignInBlocker({ authMode: "client_secret", tenantId: null })?.code,
    ).toBe("MISSING_TENANT_ID");
  });

  it("certificate: tenant gap reported first, then the missing PEM", () => {
    expect(fabricSignInBlocker({ authMode: "certificate" })?.code).toBe(
      "MISSING_TENANT_ID",
    );
    const gap = fabricSignInBlocker({ authMode: "certificate", tenantId: "tid" });
    expect(gap?.code).toBe("MISSING_CERTIFICATE");
    expect(gap?.message).toMatch(/PEM certificate/);
    expect(
      fabricSignInBlocker({
        authMode: "certificate",
        tenantId: "tid",
        certificatePem: "-----BEGIN CERTIFICATE-----\nabc",
      }),
    ).toBeNull();
    expect(
      fabricSignInBlocker({ authMode: "certificate", tenantId: "tid", certificatePem: "  " })
        ?.code,
    ).toBe("MISSING_CERTIFICATE");
  });

  it("default_azure never blocks — the host identity supplies everything", () => {
    expect(fabricSignInBlocker({ authMode: "default_azure" })).toBeNull();
    expect(
      fabricSignInBlocker({ authMode: "default_azure", tenantId: null, certificatePem: null }),
    ).toBeNull();
  });

  it("tenant-gap message names the material the active mode actually needs", () => {
    expect(fabricSignInBlocker({})?.message).toMatch(/client secret/);
    expect(fabricSignInBlocker({ authMode: "certificate" })?.message).toMatch(
      /certificate/,
    );
  });
});

describe("dialog copy", () => {
  it("labels/help cover every mode", () => {
    for (const m of FABRIC_AUTH_MODES) {
      expect(FABRIC_AUTH_MODE_LABELS[m]).toBeTruthy();
      expect(FABRIC_AUTH_MODE_HELP[m]).toBeTruthy();
    }
  });
  it("default_azure help is honest about the hosting constraint", () => {
    expect(FABRIC_AUTH_MODE_HELP.default_azure).toMatch(/run in Azure/i);
    expect(FABRIC_AUTH_MODE_HELP.default_azure).toMatch(/on-prem host cannot/i);
  });
});

describe("classifyCertificateExpiry (Task #433)", () => {
  const NOW = new Date("2026-08-21T12:00:00.000Z");
  const days = (n: number) =>
    new Date(NOW.getTime() + n * 86_400_000).toISOString();

  it("null for absent or unparseable input — legacy rows render nothing", () => {
    expect(classifyCertificateExpiry(null, NOW)).toBeNull();
    expect(classifyCertificateExpiry(undefined, NOW)).toBeNull();
    expect(classifyCertificateExpiry("", NOW)).toBeNull();
    expect(classifyCertificateExpiry("not-a-date", NOW)).toBeNull();
  });

  it("expired: past instants, including the exact boundary", () => {
    expect(classifyCertificateExpiry(days(-3), NOW)).toEqual({
      state: "expired",
      daysRemaining: -3,
    });
    // notAfter === now → already unusable for the NEXT sign-in.
    expect(classifyCertificateExpiry(NOW.toISOString(), NOW)?.state).toBe(
      "expired",
    );
  });

  it("expiring_soon: anywhere inside the shared warning window", () => {
    const soon = classifyCertificateExpiry(days(10), NOW);
    expect(soon).toEqual({ state: "expiring_soon", daysRemaining: 10 });
    // one hour left → 0 whole days, still a warning, never "ok"
    expect(
      classifyCertificateExpiry(
        new Date(NOW.getTime() + 3_600_000).toISOString(),
        NOW,
      ),
    ).toEqual({ state: "expiring_soon", daysRemaining: 0 });
    // exactly at the window edge counts as soon (<=)
    expect(
      classifyCertificateExpiry(days(CERTIFICATE_EXPIRY_WARNING_DAYS), NOW)
        ?.state,
    ).toBe("expiring_soon");
  });

  it("ok: beyond the warning window", () => {
    expect(
      classifyCertificateExpiry(days(CERTIFICATE_EXPIRY_WARNING_DAYS + 1), NOW),
    ).toEqual({ state: "ok", daysRemaining: CERTIFICATE_EXPIRY_WARNING_DAYS + 1 });
    expect(classifyCertificateExpiry(days(365), NOW)?.state).toBe("ok");
  });

  it("warning window is ~30 days as specified", () => {
    expect(CERTIFICATE_EXPIRY_WARNING_DAYS).toBe(30);
  });
});

describe("scrubPemMaterial (Task #418)", () => {
  const PEM =
    "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----";

  it("removes the exact submitted PEM while keeping the diagnostic", async () => {
    const { scrubPemMaterial } = await import("./fabricProbeAuth");
    const out = scrubPemMaterial(`parse failed for ${PEM} (bad ASN.1)`, PEM);
    expect(out).not.toContain("MIIB");
    expect(out).not.toContain("BEGIN");
    expect(out).toContain("(pem redacted)");
    expect(out).toContain("bad ASN.1");
  });

  it("removes complete PEM blocks with no exact PEM provided", async () => {
    const { scrubPemMaterial } = await import("./fabricProbeAuth");
    const out = scrubPemMaterial(
      "err -----BEGIN PRIVATE KEY-----\nSOMEKEY\n-----END PRIVATE KEY----- tail",
    );
    expect(out).not.toContain("SOMEKEY");
    expect(out).toContain("(pem redacted)");
    expect(out).toContain("tail");
  });

  it("truncates at an unterminated BEGIN so a partial key can never trail out", async () => {
    const { scrubPemMaterial } = await import("./fabricProbeAuth");
    const out = scrubPemMaterial("cut short: -----BEGIN CERTIFICATE-----\nMIIBpartial");
    expect(out).not.toContain("MIIBpartial");
    expect(out.endsWith("(pem redacted)")).toBe(true);
  });

  it("leaves benign text untouched", async () => {
    const { scrubPemMaterial } = await import("./fabricProbeAuth");
    expect(scrubPemMaterial("AADSTS700016: app not found")).toBe(
      "AADSTS700016: app not found",
    );
  });
});
