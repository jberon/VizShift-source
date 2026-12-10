import { describe, expect, it, vi } from "vitest";
import { isRecoveryExemptPortalBoot } from "./migration-recovery";

const cutover: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  REPLIT_DEPLOYMENT: "1",
  PORTAL_ONLY: "true",
  SKIP_MIGRATIONS_ON_BOOT: "true",
};

describe("non-MSSQL portal boot recovery exemption", () => {
  it.each(["sqlite", undefined])("exempts the database-free cutover for provider %s", (provider) => {
    const resolve = vi.fn(() => "sqlite" as const);
    expect(isRecoveryExemptPortalBoot({ ...cutover, DB_PROVIDER: provider }, resolve)).toBe(true);
    expect(resolve).toHaveBeenCalledOnce();
  });
  it("accepts an unset-provider non-MSSQL demo only after provider resolution", () => {
    expect(isRecoveryExemptPortalBoot(
      { ...cutover, DATABASE_URL: "postgresql://example.invalid/demo" },
      () => "sqlite",
    )).toBe(true);
  });
  it("never exempts MSSQL even with the explicit stateless flag", () => {
    expect(isRecoveryExemptPortalBoot(
      { ...cutover, DB_PROVIDER: "mssql", PORTAL_STATELESS_BOOT: "true" },
      () => "mssql",
    )).toBe(false);
  });
  it("propagates ambiguous/unsupported provider errors instead of calling them demos", () => {
    const resolve = () => { throw new Error("SQL Server configured but DB_PROVIDER unset"); };
    expect(() => isRecoveryExemptPortalBoot(cutover, resolve)).toThrow("SQL Server configured");
  });
  it.each([
    { NODE_ENV: "development" },
    { PORTAL_ONLY: "false" },
    { SKIP_MIGRATIONS_ON_BOOT: "false" },
    { SKIP_MIGRATIONS_ON_BOOT: undefined },
    { REPLIT_DEPLOYMENT: undefined },
    { REPLIT_DEPLOYMENT: "false" },
    { PORTAL_STATELESS_BOOT: "false" },
  ])("retains normal startup outside the approved scope: %j", (override) => {
    const resolve = vi.fn(() => "sqlite" as const);
    expect(isRecoveryExemptPortalBoot({ ...cutover, ...override }, resolve)).toBe(false);
    expect(resolve).not.toHaveBeenCalled();
  });
  it("refuses an explicit portal boot without migration skipping rather than running migrations", () => {
    expect(() => isRecoveryExemptPortalBoot(
      { ...cutover, PORTAL_STATELESS_BOOT: "true", SKIP_MIGRATIONS_ON_BOOT: undefined },
      () => "sqlite",
    )).toThrow("requires SKIP_MIGRATIONS_ON_BOOT=true");
  });
});