import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { parse } from "yaml";

const CHART_DIR = join(__dirname, "..", "deploy", "helm", "vizshift");
const read = (name: string) => readFileSync(join(CHART_DIR, name), "utf8");
const values = (name: string): any => parse(read(name));

describe("Helm installation postures", () => {
  it("requires an explicit profile in an overlay", () => {
    expect(values("values.yaml").deployment.profile).toBe("");
    expect(values("values-development.yaml").deployment.profile).toBe("development");
    expect(values("values-prod-ha.yaml").deployment.profile).toBe("production");
    expect(read("templates/000-validate.yaml")).toContain("deployment.profile must be explicitly selected");
  });

  it("keeps development deterministic, persistent, and explicitly non-production", () => {
    const v = values("values-development.yaml");
    expect(v.externalSecrets.enabled).toBe(false);
    expect(v.secret.create).toBe(true);
    expect(v.secret.data).toEqual({});
    expect(v.image.pullPolicy).toBe("IfNotPresent");
    expect(v.web.replicaCount).toBe(1);
    expect(v.worker.replicaCount).toBe(1);
    expect(v.web.env).toMatchObject({ NODE_ENV: "development", WORKER_MODE: "external" });
    expect(v.worker.env).toMatchObject({ NODE_ENV: "development", WORKER_MODE: "external" });
    expect(v.web.hpa.enabled).toBe(false);
    expect(v.worker.hpa.enabled).toBe(false);
    expect(v.persistence.enabled).toBe(true);
    expect(v.config.STORAGE_DRIVER).toBe("local");
  });

  it("pins production to ESO, S3, and an operator-supplied digest", () => {
    const v = values("values-prod-ha.yaml");
    expect(v.externalSecrets.enabled).toBe(true);
    expect(v.secret.create).toBe(false);
    expect(v.config.STORAGE_DRIVER).toBe("s3");
    expect(v.config.S3_BUCKET).toBe("");
    expect(values("values.yaml").image.digest).toBe("");
    expect(v.externalSecrets.keys).toEqual(expect.arrayContaining([
      "S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY",
    ]));
  });
});

describe("Helm template safety wiring", () => {
  it("uses one digest-aware image helper everywhere", () => {
    const helper = read("templates/_helpers.tpl");
    expect(helper).toContain("printf \"%s@%s\"");
    for (const file of ["web-deployment.yaml", "worker-deployment.yaml", "cronjob-bucket-audit.yaml"]) {
      expect(read(`templates/${file}`)).toContain('include "vizshift.image"');
    }
    const validation = read("templates/000-validate.yaml");
    expect(validation).toContain("^sha256:[0-9a-f]{64}$");
    expect(validation).toContain("mutable tag-only images are forbidden");
  });

  it("creates or reuses one retained PVC mounted into web and worker", () => {
    const pvc = read("templates/pvc.yaml");
    expect(pvc).toContain(".Values.persistence.existingClaim");
    expect(pvc).toContain("helm.sh/resource-policy: keep");
    expect(pvc).toContain(".Values.persistence.storageClass");
    expect(pvc).toContain(".Values.persistence.accessMode");
    for (const file of ["web-deployment.yaml", "worker-deployment.yaml"]) {
      const template = read(`templates/${file}`);
      expect(template).toContain('name: storage');
      expect(template).toContain('include "vizshift.persistenceClaimName"');
      expect(template).toContain(".Values.persistence.mountPath");
    }
  });

  it("injects every runtime guard fact", () => {
    const template = read("templates/configmap.yaml");
    for (const name of [
      "DEPLOYMENT_PROFILE", "DEPLOYMENT_WEB_REPLICAS",
      "DEPLOYMENT_WORKER_REPLICAS", "STORAGE_PERSISTENCE_ENABLED",
      "STORAGE_PERSISTENCE_SHARED", "LOCAL_STORAGE_RISK_ACKNOWLEDGEMENT",
      "RELEASE_IMAGE_DIGEST", "LOCAL_STORAGE_DIR",
    ]) expect(template).toContain(`${name}:`);
    expect(template).toContain(".Values.web.hpa.maxReplicas");
    expect(template).toContain(".Values.worker.hpa.maxReplicas");
  });

  it("rejects unsafe production combinations before rollout", () => {
    const validation = read("templates/000-validate.yaml");
    for (const required of [
      "production requires externalSecrets.enabled=true",
      "production local storage requires persistence.enabled=true",
      "persistence.accessMode=ReadWriteMany",
      "exact localStorageRiskAcknowledgement",
      "production S3 storage requires config.S3_BUCKET",
      "production S3 storage requires upload.mode",
      "config.STORAGE_DRIVER must be one of",
    ]) expect(validation).toContain(required);
    expect(validation).toContain("I understand local storage requires a shared RWX volume and accept the operational risk.");
    expect(validation).not.toMatch(/(?:webEffective|workerEffective|gt \\$web|gt \\$worker)/);
    const rwxGuard = validation.indexOf('ne .Values.persistence.accessMode "ReadWriteMany"');
    const localBranch = validation.indexOf('else if eq $driver "local"');
    expect(rwxGuard).toBeGreaterThan(localBranch);
    expect(validation.slice(localBranch, rwxGuard)).not.toContain("replica");
  });
});