import { createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import type { WindowsPackageIdentity } from "@shared/windowsRelease";
import type { WindowsArtifact } from "./windowsArtifact";
import { readReleaseFile } from "./windowsReleaseFiles";

export const INVENTORY_FILE = "dependency-inventory.json";
export const packageNameSchema = z.string().max(214)
  .regex(/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/);
const versionSchema = z.string().max(256)
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
const versionsSchema = z.record(packageNameSchema, z.array(versionSchema).min(1).max(200))
  .superRefine((inventory, ctx) => {
    const names = Object.keys(inventory);
    const versions = Object.values(inventory);
    if (names.length === 0 || names.length > 20_000
      || versions.reduce((n, list) => n + list.length, 0) > 30_000
      || versions.some((list) => new Set(list).size !== list.length)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid inventory size or duplicate versions" });
    }
  });
const inventorySchema = z.object({
  schemaVersion: z.literal(1),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  nodeVersion: z.string().regex(/^v\d+\.\d+\.\d+$/),
  packageLockSha256: z.string().regex(/^[a-f0-9]{64}$/),
  full: versionsSchema,
  production: versionsSchema,
}).strict();

export type WindowsAdvisoryInventory = z.infer<typeof inventorySchema>;
export interface BoundWindowsInventory {
  identity: WindowsPackageIdentity;
  inventory: WindowsAdvisoryInventory;
}

/** Do not infer an inventory from the running server or an unrelated lockfile. */
export async function readWindowsInventory(artifact: WindowsArtifact): Promise<BoundWindowsInventory> {
  const manifest = artifact.manifest;
  const binding = manifest?.securityAudit;
  if (!artifact.info.available || !artifact.directory || !manifest || !binding
    || binding.candidateZipSha256 !== artifact.info.sha256
    || Date.parse(binding.completedAt) > Date.parse(manifest.verification.completedAt!)
    || Date.parse(binding.completedAt) > Date.now()) {
    throw new Error("Missing or invalid Windows inventory binding");
  }
  const bytes = await readReleaseFile(path.join(artifact.directory, INVENTORY_FILE), 4 * 1024 * 1024);
  if (createHash("sha256").update(bytes).digest("hex") !== binding.inventorySha256) {
    throw new Error("Windows inventory hash mismatch");
  }
  const inventory = inventorySchema.parse(JSON.parse(bytes.toString("utf8")));
  if (inventory.packageLockSha256 !== binding.packageLockSha256
    || inventory.revision !== manifest.revision
    || inventory.nodeVersion !== `v${manifest.nodeVersion.replace(/^v/, "")}`
    || Object.entries(inventory.production).some(([name, versions]) =>
      versions.some((version) => !inventory.full[name]?.includes(version)))) {
    throw new Error("Windows inventory identity mismatch");
  }
  return {
    inventory,
    identity: {
      zipSha256: artifact.info.sha256!,
      packageLockSha256: inventory.packageLockSha256,
      inventorySha256: binding.inventorySha256,
    },
  };
}