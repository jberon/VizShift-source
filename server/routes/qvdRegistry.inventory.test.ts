import { describe, expect, it } from "vitest";
import type { Express } from "express";
import { registerQvdRegistryRoutes } from "./qvdRegistry";

describe("QVD registry route inventory", () => {
  it("preserves every method/path and its load-bearing registration order", () => {
    const inventory: string[] = [];
    const app = Object.fromEntries(
      ["get", "post", "put", "delete"].map((method) => [
        method,
        (path: string) => inventory.push(`${method.toUpperCase()} ${path}`),
      ]),
    ) as unknown as Express;

    registerQvdRegistryRoutes(app);

    expect(inventory).toEqual([
      "GET /api/admin/qvd-registry",
      "POST /api/admin/qvd-registry",
      "GET /api/admin/qvd-registry/template.csv",
      "POST /api/admin/qvd-registry/import",
      "GET /api/admin/qvd-registry/catalog-credentials",
      "PUT /api/admin/qvd-registry/catalog-credentials",
      "DELETE /api/admin/qvd-registry/catalog-credentials",
      "POST /api/admin/qvd-registry/import-from-catalog",
      "GET /api/admin/qvd-registry/probe-credentials",
      "PUT /api/admin/qvd-registry/probe-credentials",
      "POST /api/admin/qvd-registry/probe-credentials/test",
      "POST /api/admin/qvd-registry/probe-credentials/carry-over",
      "DELETE /api/admin/qvd-registry/probe-credentials/:fingerprint",
      "POST /api/admin/qvd-registry/validate",
      "GET /api/admin/qvd-registry/:id/affected-jobs",
      "POST /api/admin/qvd-registry/:id/requeue-affected",
      "DELETE /api/admin/qvd-registry/:id",
      "GET /api/admin/qvd-registry/health-trend",
      "GET /api/admin/qvd-registry/:id/history",
      "PUT /api/admin/qvd-registry/:id",
      "POST /api/admin/qvd-registry/:id/preview-retarget",
      "POST /api/admin/qvd-registry/:id/preflight",
      "POST /api/admin/qvd-registry/bulk-retarget",
      "GET /api/admin/qvd-registry/rebind-suggestions",
      "POST /api/admin/qvd-registry/rebind-suggestions/:id/accept",
      "POST /api/admin/qvd-registry/rebind-suggestions/:id/dismiss",
      "GET /api/admin/qvd-registry/suggestions",
      "POST /api/admin/qvd-registry/suggestions/:id/accept",
      "POST /api/admin/qvd-registry/suggestions/:id/dismiss",
    ]);

    const dynamicPut = inventory.indexOf("PUT /api/admin/qvd-registry/:id");
    expect(inventory.indexOf("PUT /api/admin/qvd-registry/catalog-credentials"))
      .toBeLessThan(dynamicPut);
    expect(inventory.indexOf("POST /api/admin/qvd-registry/validate"))
      .toBeLessThan(dynamicPut);
  });
});