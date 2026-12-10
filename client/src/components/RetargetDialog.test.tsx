/**
 * RetargetDialog — the on-prem ⇄ Fabric move dialog.
 *
 * Covers the wiring that keeps the flagship story honest:
 * - closed (null entry) renders nothing;
 * - schema/table carry-over is displayed, server/database are editable;
 * - Preview/apply stay disabled until both server and database are set
 *   (the server must never receive a half-built config);
 * - sibling entries on the same server surface the bulk option with
 *   per-database mapping inputs;
 * - probe-credential continuity (Task #361): a retarget off a
 *   credentialed host must warn/offer carry-over BEFORE apply and,
 *   on the server-reported impact, either carry the sign-in over or
 *   open the Add-credentials dialog pre-filled with the new
 *   fingerprint — never a silent downgrade to reachability-only.
 *
 * jsdom can't drive the Radix kind Select, so the same-kind carry
 * checkbox is covered via the exported pure `computeCredentialPlan`
 * and the apply-flow tests (server-authoritative `carryEligible` +
 * carry checkbox defaulting to checked).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import {
  RetargetDialog,
  computeCredentialPlan,
  type ProbeCredentialImpact,
} from "./RetargetDialog";
import type { QvdRegistryEntry } from "@shared/schema";

vi.mock("@/lib/queryClient", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/queryClient")>();
  return { ...mod, apiRequest: vi.fn() };
});

const SQL_FP = "sql_server:sql-host.corp.example.org:1433";
const FABRIC_FP = "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433";

function entry(over: Partial<QvdRegistryEntry> = {}): QvdRegistryEntry {
  return {
    id: "e1",
    filenamePattern: "sales_*.qvd",
    upstreamKind: "sql_server",
    upstreamConfig: {
      server: "sql-host.corp.example.org",
      database: "SalesDW",
      schema: "dbo",
      table: "FactSales",
    },
    notes: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...over,
  } as QvdRegistryEntry;
}

function renderDialog(
  e: QvdRegistryEntry | null,
  all: QvdRegistryEntry[] = [],
  opts: {
    creds?: ReadonlySet<string>;
    onAddCredentials?: (fp: string) => void;
    onClose?: () => void;
  } = {},
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <RetargetDialog
        entry={e}
        allEntries={all}
        onClose={opts.onClose ?? (() => {})}
        storedCredentialFingerprints={opts.creds ?? new Set()}
        onAddCredentials={opts.onAddCredentials ?? (() => {})}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
});

describe("RetargetDialog", () => {
  it("renders nothing when no entry is selected", () => {
    renderDialog(null);
    expect(screen.queryByTestId("dialog-retarget")).toBeNull();
  });

  it("shows the entry, defaults target to Fabric for a sql_server row, and keeps buttons disabled until server+database are set", () => {
    renderDialog(entry(), [entry()]);
    expect(screen.getByTestId("dialog-retarget")).toBeTruthy();
    // Carry-over identity shown.
    expect(screen.getByText(/sales_\*\.qvd/)).toBeTruthy();
    // sql_server row defaults to a Fabric target (the headline move).
    expect(screen.getByTestId("select-retarget-kind").textContent).toContain("Fabric");

    const previewBtn = screen.getByTestId("button-retarget-preview") as HTMLButtonElement;
    const applyBtn = screen.getByTestId("button-retarget-apply") as HTMLButtonElement;
    // Database is prefilled from the entry, but server starts empty → disabled.
    expect(previewBtn.disabled).toBe(true);
    expect(applyBtn.disabled).toBe(true);

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    expect((screen.getByTestId("button-retarget-preview") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("button-retarget-apply") as HTMLButtonElement).disabled).toBe(false);
  });

  it("offers bulk retarget with per-database mapping when siblings share the server", () => {
    const a = entry();
    const b = entry({ id: "e2", filenamePattern: "inv_*.qvd", upstreamConfig: {
      server: "SQL-HOST.corp.example.org", // case-insensitive match
      database: "InventoryDW",
      table: "FactInventory",
    }});
    const c = entry({ id: "e3", filenamePattern: "other.qvd", upstreamConfig: {
      server: "unrelated-host",
      database: "X",
      table: "T",
    }});
    renderDialog(a, [a, b, c]);

    const bulkBox = screen.getByTestId("checkbox-retarget-bulk");
    // Only ONE sibling (b) — c is on a different server.
    expect(screen.getByText(/1 other entr/)).toBeTruthy();

    fireEvent.click(bulkBox);
    // Distinct databases across entry + siblings → mapping inputs for both.
    expect(screen.getByTestId("input-dbmap-SalesDW")).toBeTruthy();
    expect(screen.getByTestId("input-dbmap-InventoryDW")).toBeTruthy();
    // Bulk apply requires a dry-run first.
    expect((screen.getByTestId("button-retarget-bulk-apply") as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not offer bulk when the entry has no same-server siblings", () => {
    const a = entry();
    renderDialog(a, [a]);
    expect(screen.queryByTestId("checkbox-retarget-bulk")).toBeNull();
  });

  // ─── Task #361: probe-credential continuity ─────────────────────────

  it("warns before a cross-kind move off a credentialed host (no carry checkbox)", () => {
    renderDialog(entry(), [entry()], { creds: new Set([SQL_FP]) });
    // Nothing until a target server is typed (no new fingerprint yet).
    expect(screen.queryByTestId("box-credential-continuity")).toBeNull();

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    expect(screen.getByTestId("text-credential-warning").textContent).toMatch(
      /can't carry over/i,
    );
    expect(screen.queryByTestId("checkbox-carry-credential")).toBeNull();
  });

  it("notes when the new endpoint is already covered by stored credentials", () => {
    renderDialog(entry(), [entry()], { creds: new Set([SQL_FP, FABRIC_FP]) });
    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    expect(screen.getByTestId("text-credential-covered")).toBeTruthy();
    expect(screen.queryByTestId("text-credential-warning")).toBeNull();
  });

  it("shows no credential box when the old host has no stored sign-in", () => {
    renderDialog(entry(), [entry()]);
    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    expect(screen.queryByTestId("box-credential-continuity")).toBeNull();
  });

  it("opens Add-credentials pre-filled with the new fingerprint when the server reports credentialLost", async () => {
    const impact: ProbeCredentialImpact = {
      previousFingerprint: SQL_FP,
      newFingerprint: FABRIC_FP,
      previousHadCredential: true,
      newHasCredential: false,
      credentialLost: true,
      carryEligible: false,
    };
    vi.mocked(apiRequest).mockResolvedValue({
      json: async () => ({ entry: entry(), probeCredential: impact }),
    } as unknown as Response);
    const onAddCredentials = vi.fn();
    const onClose = vi.fn();
    renderDialog(entry(), [entry()], {
      creds: new Set([SQL_FP]),
      onAddCredentials,
      onClose,
    });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() => expect(onAddCredentials).toHaveBeenCalledWith(FABRIC_FP));
    expect(onClose).toHaveBeenCalled();
    // Only the PUT — no carry-over call for a cross-kind move.
    expect(vi.mocked(apiRequest)).toHaveBeenCalledTimes(1);
  });

  it("carries the sign-in over when the server reports carryEligible (checkbox defaults on)", async () => {
    const NEW_SQL_FP = "sql_server:edw-new.corp.example.org:1433";
    const impact: ProbeCredentialImpact = {
      previousFingerprint: SQL_FP,
      newFingerprint: NEW_SQL_FP,
      previousHadCredential: true,
      newHasCredential: false,
      credentialLost: true,
      carryEligible: true,
    };
    vi.mocked(apiRequest).mockImplementation(async (_method, url) => {
      if (url.includes("/carry-over")) {
        return {
          json: async () => ({
            ok: true,
            fingerprint: NEW_SQL_FP,
            // Task #369: server verifies the sign-in immediately.
            verification: {
              status: "verified",
              message: "Connected — SELECT 1 succeeded",
              durationMs: 42,
            },
          }),
        } as unknown as Response;
      }
      return {
        json: async () => ({ entry: entry(), probeCredential: impact }),
      } as unknown as Response;
    });
    const onAddCredentials = vi.fn();
    renderDialog(entry(), [entry()], { creds: new Set([SQL_FP]), onAddCredentials });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "edw-new.corp.example.org" },
    });
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() =>
      expect(vi.mocked(apiRequest)).toHaveBeenCalledWith(
        "POST",
        "/api/admin/qvd-registry/probe-credentials/carry-over",
        { fromFingerprint: SQL_FP, toFingerprint: NEW_SQL_FP },
      ),
    );
    // Carry succeeded AND the sign-in verified → no prompt to re-enter.
    expect(onAddCredentials).not.toHaveBeenCalled();
  });

  // ─── Task #369: immediate post-carry-over sign-in verification ─────

  it("opens Add-credentials for re-entry when the carried-over sign-in FAILS verification", async () => {
    const NEW_SQL_FP = "sql_server:edw-new.corp.example.org:1433";
    const impact: ProbeCredentialImpact = {
      previousFingerprint: SQL_FP,
      newFingerprint: NEW_SQL_FP,
      previousHadCredential: true,
      newHasCredential: false,
      credentialLost: true,
      carryEligible: true,
    };
    vi.mocked(apiRequest).mockImplementation(async (_method, url) => {
      if (url.includes("/carry-over")) {
        // The COPY succeeded (200/ok) — only the sign-in check failed.
        return {
          json: async () => ({
            ok: true,
            fingerprint: NEW_SQL_FP,
            verification: {
              status: "failed",
              message: "Login failed for user 'svc_probe'",
              durationMs: 87,
              errorCode: "PROBE_FAILED",
            },
          }),
        } as unknown as Response;
      }
      return {
        json: async () => ({ entry: entry(), probeCredential: impact }),
      } as unknown as Response;
    });
    const onAddCredentials = vi.fn();
    renderDialog(entry(), [entry()], { creds: new Set([SQL_FP]), onAddCredentials });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "edw-new.corp.example.org" },
    });
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    // Dead login caught the moment it was created → re-enter credentials
    // for the new endpoint without leaving the flow.
    await waitFor(() => expect(onAddCredentials).toHaveBeenCalledWith(NEW_SQL_FP));
  });

  it("does not prompt for re-entry when verification was impossible (status 'unverified')", async () => {
    const NEW_SQL_FP = "sql_server:edw-new.corp.example.org:1433";
    const impact: ProbeCredentialImpact = {
      previousFingerprint: SQL_FP,
      newFingerprint: NEW_SQL_FP,
      previousHadCredential: true,
      newHasCredential: false,
      credentialLost: true,
      carryEligible: true,
    };
    let carryCalled = false;
    vi.mocked(apiRequest).mockImplementation(async (_method, url) => {
      if (url.includes("/carry-over")) {
        carryCalled = true;
        return {
          json: async () => ({
            ok: true,
            fingerprint: NEW_SQL_FP,
            verification: {
              status: "unverified",
              message: "sql_server probe driver unavailable in this build",
              durationMs: 1,
              errorCode: "DRIVER_UNAVAILABLE",
            },
          }),
        } as unknown as Response;
      }
      return {
        json: async () => ({ entry: entry(), probeCredential: impact }),
      } as unknown as Response;
    });
    const onAddCredentials = vi.fn();
    renderDialog(entry(), [entry()], { creds: new Set([SQL_FP]), onAddCredentials });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "edw-new.corp.example.org" },
    });
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() => expect(carryCalled).toBe(true));
    // "Couldn't check from here" is NOT "the login is dead" — no re-entry
    // prompt; the toast keeps the next-Validate guidance instead.
    expect(onAddCredentials).not.toHaveBeenCalled();
  });

  it("falls back to Add-credentials when the carry-over call fails", async () => {
    const NEW_SQL_FP = "sql_server:edw-new.corp.example.org:1433";
    const impact: ProbeCredentialImpact = {
      previousFingerprint: SQL_FP,
      newFingerprint: NEW_SQL_FP,
      previousHadCredential: true,
      newHasCredential: false,
      credentialLost: true,
      carryEligible: true,
    };
    vi.mocked(apiRequest).mockImplementation(async (_method, url) => {
      if (url.includes("/carry-over")) {
        throw new Error("409: the stored credential cannot be decrypted");
      }
      return {
        json: async () => ({ entry: entry(), probeCredential: impact }),
      } as unknown as Response;
    });
    const onAddCredentials = vi.fn();
    renderDialog(entry(), [entry()], { creds: new Set([SQL_FP]), onAddCredentials });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "edw-new.corp.example.org" },
    });
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() => expect(onAddCredentials).toHaveBeenCalledWith(NEW_SQL_FP));
  });

  it("stays quiet when the retarget response reports no credential impact", async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      json: async () => ({ entry: entry() }),
    } as unknown as Response);
    const onAddCredentials = vi.fn();
    const onClose = vi.fn();
    renderDialog(entry(), [entry()], { onAddCredentials, onClose });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onAddCredentials).not.toHaveBeenCalled();
  });

  // ─── Task #365: inline Entra service-principal capture ──────────────
  // Fabric targets show an expandable "Entra credentials" section so the
  // admin can test + store the probe's service principal without leaving
  // the dialog. Store-first ordering: the credential PUT lands BEFORE the
  // retarget write (so the server reports the endpoint covered), and a
  // failed store aborts the retarget entirely.

  const fillSpFields = () => {
    fireEvent.click(screen.getByTestId("checkbox-entra-credentials"));
    fireEvent.change(screen.getByTestId("input-retarget-sp-tenant"), {
      target: { value: "tenant-1" },
    });
    fireEvent.change(screen.getByTestId("input-retarget-sp-client-id"), {
      target: { value: "client-1" },
    });
    fireEvent.change(screen.getByTestId("input-retarget-sp-secret"), {
      target: { value: "s3cret" },
    });
  };

  it("shows the Entra section for a fabric target, collapsed by default", () => {
    renderDialog(entry(), [entry()]);
    expect(screen.getByTestId("box-entra-credentials")).toBeTruthy();
    expect(screen.queryByTestId("input-retarget-sp-tenant")).toBeNull();
    fireEvent.click(screen.getByTestId("checkbox-entra-credentials"));
    expect(screen.getByTestId("input-retarget-sp-tenant")).toBeTruthy();
    expect(screen.getByTestId("input-retarget-sp-client-id")).toBeTruthy();
    expect(screen.getByTestId("input-retarget-sp-secret")).toBeTruthy();
  });

  it("tests the service principal against the new endpoint and shows the result inline", async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      json: async () => ({ ok: true, message: "Connected — SELECT 1 succeeded", durationMs: 42 }),
    } as unknown as Response);
    renderDialog(entry(), [entry()]);

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    fireEvent.click(screen.getByTestId("checkbox-entra-credentials"));
    // Disabled until all three values are present.
    expect((screen.getByTestId("button-retarget-sp-test") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("input-retarget-sp-tenant"), {
      target: { value: "tenant-1" },
    });
    fireEvent.change(screen.getByTestId("input-retarget-sp-client-id"), {
      target: { value: "client-1" },
    });
    fireEvent.change(screen.getByTestId("input-retarget-sp-secret"), {
      target: { value: "s3cret" },
    });
    const testBtn = screen.getByTestId("button-retarget-sp-test") as HTMLButtonElement;
    expect(testBtn.disabled).toBe(false);
    fireEvent.click(testBtn);

    await waitFor(() =>
      expect(screen.getByTestId("text-retarget-sp-test-result").textContent).toMatch(
        /Connection succeeded/,
      ),
    );
    // Exercises the REAL test endpoint, keyed to the new fingerprint and
    // aimed at the target warehouse (prefilled from the entry).
    expect(vi.mocked(apiRequest)).toHaveBeenCalledWith(
      "POST",
      "/api/admin/qvd-registry/probe-credentials/test",
      {
        fingerprint: FABRIC_FP,
        user: "client-1",
        password: "s3cret",
        tenantId: "tenant-1",
        database: "SalesDW",
      },
    );
    // Editing any field invalidates the stale green tick.
    fireEvent.change(screen.getByTestId("input-retarget-sp-secret"), {
      target: { value: "other" },
    });
    expect(screen.queryByTestId("text-retarget-sp-test-result")).toBeNull();
  });

  it("stores inline Entra credentials BEFORE the retarget and never bounces to Add-credentials", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    vi.mocked(apiRequest).mockImplementation(async (method, url, body) => {
      calls.push({ method, url, body });
      if (url.endsWith("/probe-credentials")) {
        return { json: async () => ({ ok: true }) } as unknown as Response;
      }
      const impact: ProbeCredentialImpact = {
        previousFingerprint: SQL_FP,
        newFingerprint: FABRIC_FP,
        previousHadCredential: false,
        newHasCredential: true, // covered by the credential stored a moment ago
        credentialLost: false,
        carryEligible: false,
      };
      return {
        json: async () => ({ entry: entry(), probeCredential: impact }),
      } as unknown as Response;
    });
    const onAddCredentials = vi.fn();
    const onClose = vi.fn();
    renderDialog(entry(), [entry()], { onAddCredentials, onClose });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    fillSpFields();
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "PUT /api/admin/qvd-registry/probe-credentials",
      "PUT /api/admin/qvd-registry/e1",
    ]);
    expect(calls[0].body).toEqual({
      fingerprint: FABRIC_FP,
      user: "client-1",
      password: "s3cret",
      tenantId: "tenant-1",
    });
    expect(onAddCredentials).not.toHaveBeenCalled();
  });

  it("aborts the retarget when the credential store fails (dialog stays open)", async () => {
    vi.mocked(apiRequest).mockImplementation(async (_method, url) => {
      if (url.endsWith("/probe-credentials")) {
        throw new Error("500: encryption key unavailable");
      }
      return { json: async () => ({ entry: entry() }) } as unknown as Response;
    });
    const onClose = vi.fn();
    renderDialog(entry(), [entry()], { onClose });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    fillSpFields();
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() => expect(vi.mocked(apiRequest)).toHaveBeenCalledTimes(1));
    // Mutation settles (spinner clears) with ONLY the failed credential
    // PUT — the retarget write never fired and the dialog stays open.
    await waitFor(() =>
      expect(
        (screen.getByTestId("button-retarget-apply") as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(vi.mocked(apiRequest)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(apiRequest)).toHaveBeenCalledWith(
      "PUT",
      "/api/admin/qvd-registry/probe-credentials",
      expect.anything(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("blocks apply while the service principal is only partially entered", () => {
    renderDialog(entry(), [entry()]);
    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    fireEvent.click(screen.getByTestId("checkbox-entra-credentials"));
    fireEvent.change(screen.getByTestId("input-retarget-sp-tenant"), {
      target: { value: "tenant-1" },
    });
    expect(screen.getByTestId("text-sp-partial-warning")).toBeTruthy();
    expect((screen.getByTestId("button-retarget-apply") as HTMLButtonElement).disabled).toBe(true);
    // Clearing the field unblocks (retarget without storing).
    fireEvent.change(screen.getByTestId("input-retarget-sp-tenant"), {
      target: { value: "" },
    });
    expect((screen.getByTestId("button-retarget-apply") as HTMLButtonElement).disabled).toBe(false);
  });

  it("collapsing the section clears the fields so nothing is stored on apply", async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      json: async () => ({ entry: entry() }),
    } as unknown as Response);
    const onClose = vi.fn();
    renderDialog(entry(), [entry()], { onClose });

    fireEvent.change(screen.getByTestId("input-retarget-server"), {
      target: { value: "ws.datawarehouse.fabric.microsoft.com" },
    });
    fillSpFields();
    fireEvent.click(screen.getByTestId("checkbox-entra-credentials")); // collapse
    expect(screen.queryByTestId("input-retarget-sp-tenant")).toBeNull();
    fireEvent.click(screen.getByTestId("button-retarget-apply"));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(vi.mocked(apiRequest)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(apiRequest)).toHaveBeenCalledWith(
      "PUT",
      "/api/admin/qvd-registry/e1",
      expect.anything(),
    );
  });
});

describe("computeCredentialPlan", () => {
  const base = {
    entryKind: "sql_server" as const,
    entryConfig: { server: "sql-host.corp.example.org", database: "SalesDW" },
    storedCredentialFingerprints: new Set([SQL_FP]),
  };

  it("offers carry for a same-kind move off a credentialed host", () => {
    const plan = computeCredentialPlan({
      ...base,
      targetKind: "sql_server",
      targetServer: "edw-new.corp.example.org",
    });
    expect(plan.carryOffered).toBe(true);
    expect(plan.oldFingerprint).toBe(SQL_FP);
    expect(plan.newFingerprint).toBe("sql_server:edw-new.corp.example.org:1433");
  });

  it("never offers carry across kinds", () => {
    const plan = computeCredentialPlan({
      ...base,
      targetKind: "fabric_warehouse",
      targetServer: "ws.datawarehouse.fabric.microsoft.com",
    });
    expect(plan.fingerprintMoves).toBe(true);
    expect(plan.oldHasCredential).toBe(true);
    expect(plan.carryOffered).toBe(false);
  });

  it("does not offer carry when the new endpoint is already covered", () => {
    const plan = computeCredentialPlan({
      ...base,
      storedCredentialFingerprints: new Set([
        SQL_FP,
        "sql_server:edw-new.corp.example.org:1433",
      ]),
      targetKind: "sql_server",
      targetServer: "edw-new.corp.example.org",
    });
    expect(plan.newHasCredential).toBe(true);
    expect(plan.carryOffered).toBe(false);
  });

  it("does not offer carry when nothing was stored for the old host", () => {
    const plan = computeCredentialPlan({
      ...base,
      storedCredentialFingerprints: new Set<string>(),
      targetKind: "sql_server",
      targetServer: "edw-new.corp.example.org",
    });
    expect(plan.carryOffered).toBe(false);
  });

  it("treats a same-fingerprint 'move' (host unchanged) as no move", () => {
    const plan = computeCredentialPlan({
      ...base,
      targetKind: "sql_server",
      targetServer: "sql-host.corp.example.org,1433",
    });
    expect(plan.fingerprintMoves).toBe(false);
    expect(plan.carryOffered).toBe(false);
  });
});
