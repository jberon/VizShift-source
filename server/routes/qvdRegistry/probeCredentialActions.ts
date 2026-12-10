import type { Express, Request, Response } from "express";
import type { QvdUpstreamKind } from "@shared/schema";
import { classifyConnectionStatus } from "@shared/connectionStatus";
import { fabricSignInBlocker, normalizeFabricAuthMode } from "@shared/fabricProbeAuth";
import { appendAuditLog } from "../../audit/chain";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/errorHandler";
import { defaultDbProbe } from "../../services/qvdRegistryDbProbe";
import {
  canonicalizeFingerprint,
  createProbeCredentialIfAbsent,
  fingerprintKind,
  getProbeCredentialByFingerprint,
  hasProbeCredential,
} from "../../services/qvdProbeCredentials";
import {
  currentActor,
  auditedRegistryTransaction,
  registryAuditPayload,
  reject,
} from "./shared";
import {
  carryOverSchema,
  parseProbeFingerprint,
  probeCredSetSchema,
  type ProbeFingerprintTarget,
} from "./probeCredentialSchemas";

const TEST_PROBE_TIMEOUT_MS = 5000;

const DB_PROBEABLE_KINDS = new Set<QvdUpstreamKind>([
  "sql_server",
  "postgres",
  "mysql",
  "oracle",
  "fabric_warehouse",
]);

interface SignInCheckResult {
  ok: boolean;
  message: string;
  errorCode?: string;
  durationMs: number;
}

const UNVERIFIABLE_CODES = new Set([
  "NOT_SUPPORTED",
  "DRIVER_UNAVAILABLE",
  "MISSING_SERVICE_NAME",
]);

interface CarryOverVerification {
  status: "verified" | "failed" | "unverified";
  message: string;
  durationMs: number;
  errorCode?: string;
}

async function runProbeSignInCheck(
  target: ProbeFingerprintTarget,
  cred: {
    user: string;
    password: string;
    database?: string;
    serviceName?: string;
    trustServerCertificate?: boolean;
    allowPlaintext?: boolean;
    tenantId?: string;
    authMode?: string;
    certificatePem?: string;
  },
): Promise<SignInCheckResult> {
  const { kind, host, port, oracleTnsName } = target;
  const started = Date.now();
  let ok = false;
  let message: string;
  let errorCode: string | undefined;

  if (!DB_PROBEABLE_KINDS.has(kind)) {
    message = `${kind} cannot be tested with stored credentials — verify upstream manually`;
    errorCode = "NOT_SUPPORTED";
  } else if (kind === "oracle" && !oracleTnsName && !cred.serviceName) {
    message =
      "oracle host-based sign-in check requires a service name — run Validate (which uses the registry row's config) to verify";
    errorCode = "MISSING_SERVICE_NAME";
  } else if (kind === "fabric_warehouse" && fabricSignInBlocker(cred)) {
    const gap = fabricSignInBlocker(cred)!;
    message =
      gap.code === "MISSING_CERTIFICATE"
        ? "fabric_warehouse certificate sign-in requires the stored PEM certificate — re-save the credential with it"
        : "fabric_warehouse sign-in requires an Entra tenant ID (tenant ID + client ID + client secret or certificate)";
    errorCode = gap.code;
  } else {
    try {
      const result = await defaultDbProbe({
        kind,
        host,
        port,
        cfg: {
          query: kind === "oracle" ? "SELECT 1 FROM DUAL" : "SELECT 1",
          ...(cred.database ? { database: cred.database } : {}),
          ...(kind === "oracle" && oracleTnsName ? { tnsName: oracleTnsName } : {}),
          ...(kind === "oracle" && !oracleTnsName && cred.serviceName
            ? { serviceName: cred.serviceName }
            : {}),
        },
        credentials: {
          user: cred.user,
          password: cred.password,
          ...(cred.database ? { database: cred.database } : {}),
          ...(cred.trustServerCertificate ? { trustServerCertificate: true } : {}),
          ...(cred.allowPlaintext ? { allowPlaintext: true } : {}),
          ...(cred.tenantId ? { tenantId: cred.tenantId } : {}),
          ...(cred.authMode ? { authMode: cred.authMode } : {}),
          ...(cred.certificatePem ? { certificatePem: cred.certificatePem } : {}),
        } as {
          user: string;
          password: string;
          database?: string;
          tenantId?: string;
          authMode?: string;
          certificatePem?: string;
        },
        timeoutMs: TEST_PROBE_TIMEOUT_MS,
      });
      if (!result || result.supported === false) {
        message = `${kind} probe driver unavailable in this build`;
        errorCode = "DRIVER_UNAVAILABLE";
      } else {
        const probe = result as {
          supported: true;
          ok?: boolean;
          tableMissing?: boolean;
          error?: string;
          detail?: string;
        };
        if (probe.ok) {
          ok = true;
          message = "Sign-in verified.";
        } else if (probe.tableMissing) {
          message = "The configured target was not found.";
          errorCode = "TABLE_MISSING";
        } else {
          message = "The sign-in or verification query failed.";
          errorCode = "PROBE_FAILED";
        }
      }
    } catch {
      message = "The probe could not be completed.";
      errorCode = "PROBE_THREW";
    }
  }
  return {
    ok,
    message,
    ...(errorCode ? { errorCode } : {}),
    durationMs: Date.now() - started,
  };
}

export function registerProbeCredentialActionRoutes(app: Express): void {
  app.post(
    "/api/admin/qvd-registry/probe-credentials/test",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = probeCredSetSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const target = parseProbeFingerprint(parsed.data.fingerprint);
      if (!target) {
        return reject(res, 400, "invalid fingerprint");
      }
      const { kind, host, port, oracleTnsName } = target;
      if (kind === "oracle" && !oracleTnsName && !parsed.data.serviceName) {
        return reject(
          res,
          400,
          "oracle host-based test requires `serviceName` (Easy Connect needs host:port/service)",
        );
      }
      if (kind === "fabric_warehouse") {
        const gap = fabricSignInBlocker(parsed.data);
        if (gap) {
          return reject(
            res,
            400,
            gap.code === "MISSING_CERTIFICATE"
              ? "fabric_warehouse certificate test requires `certificatePem` (PEM certificate + private key)"
              : "fabric_warehouse test requires `tenantId` (Entra service principal: tenant ID + client ID + client secret or certificate)",
          );
        }
      }
      const { ok, message, errorCode, durationMs } = await runProbeSignInCheck(target, {
        user: parsed.data.user ?? "",
        password: parsed.data.password ?? "",
        database: parsed.data.database,
        serviceName: parsed.data.serviceName,
        trustServerCertificate: parsed.data.trustServerCertificate,
        allowPlaintext: parsed.data.allowPlaintext,
        tenantId: parsed.data.tenantId,
        authMode: parsed.data.authMode,
        certificatePem: parsed.data.certificatePem,
      });
      await appendAuditLog(
        registryAuditPayload(req, {
          op: "probe_credentials_tested",
          fingerprint: parsed.data.fingerprint,
          kind,
          host,
          port,
          user: parsed.data.user ?? "",
          hasDatabase: !!parsed.data.database,
          hasTenantId: !!parsed.data.tenantId,
          ...(kind === "fabric_warehouse"
            ? { authMode: normalizeFabricAuthMode(parsed.data.authMode) }
            : {}),
          ...(parsed.data.certificatePem ? { hasCertificate: true } : {}),
          ok,
          durationMs,
          ...(errorCode ? { errorCode } : {}),
        }),
      );
      const display = ok
        ? classifyConnectionStatus("ok", "signed_in")
        : classifyConnectionStatus(
            UNVERIFIABLE_CODES.has(errorCode ?? "") ? "not_supported" : "error",
            "none",
          );
      res.json({
        ok,
        display,
        message,
        durationMs,
      });
    }),
  );

  app.post(
    "/api/admin/qvd-registry/probe-credentials/carry-over",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = carryOverSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const from = canonicalizeFingerprint(parsed.data.fromFingerprint);
      const to = canonicalizeFingerprint(parsed.data.toFingerprint);
      if (from === to) {
        return reject(res, 400, "fromFingerprint and toFingerprint are the same endpoint");
      }
      const fromKind = fingerprintKind(from);
      const toKind = fingerprintKind(to);
      if (fromKind !== toKind) {
        return reject(
          res,
          400,
          `cannot carry a ${fromKind} credential to a ${toKind} endpoint — the sign-in models differ; add new credentials for the new endpoint instead`,
        );
      }
      const carried = await auditedRegistryTransaction(
        async (transactionalStorage) => {
          if (await hasProbeCredential(to, transactionalStorage)) {
            return {
              ok: false as const,
              status: 409,
              message:
                "the new endpoint already has stored probe credentials — clear them first if you meant to replace them",
              code: "TARGET_EXISTS",
            };
          }
          const cred = await getProbeCredentialByFingerprint(
            from,
            transactionalStorage,
          );
          if (!cred) {
            const exists = await hasProbeCredential(from, transactionalStorage);
            return {
              ok: false as const,
              status: exists ? 409 : 404,
              message: exists
                ? "the stored credential cannot be decrypted — re-enter credentials for the new endpoint"
                : "no stored probe credential for the previous endpoint",
              ...(exists ? { code: "UNDECRYPTABLE" } : {}),
            };
          }
          if (toKind === "fabric_warehouse") {
            const gap = fabricSignInBlocker(cred);
            if (gap) {
              return {
                ok: false as const,
                status: 409,
                message:
                  gap.code === "MISSING_CERTIFICATE"
                    ? "the stored credential is missing its PEM certificate — re-save it before carrying it over"
                    : "the stored credential is missing the Entra tenant ID — re-save it with tenant ID + client ID + client secret",
                code: gap.code,
              };
            }
          }
          const created = await createProbeCredentialIfAbsent(
            to,
            cred,
            currentActor(req).username,
            transactionalStorage,
          );
          if (!created) {
            return {
              ok: false as const,
              status: 409,
              message:
                "the new endpoint already has stored probe credentials — clear them first if you meant to replace them",
              code: "TARGET_EXISTS",
            };
          }
          return { ok: true as const, cred };
        },
        (result) =>
          result.ok
            ? [
                registryAuditPayload(req, {
                  op: "probe_credentials_carried_over",
                  from,
                  to,
                  user: result.cred.user,
                }),
              ]
            : [],
      );
      if (!carried.ok) {
        return reject(
          res,
          carried.status,
          carried.message,
          carried.code,
        );
      }
      const { cred } = carried;

      let verification: CarryOverVerification;
      const target = parseProbeFingerprint(to);
      try {
        if (!target) {
          verification = {
            status: "unverified",
            message: "could not parse the new fingerprint for verification",
            durationMs: 0,
            errorCode: "UNPARSEABLE_FINGERPRINT",
          };
        } else {
          const check = await runProbeSignInCheck(target, cred);
          verification = {
            status: check.ok
              ? "verified"
              : UNVERIFIABLE_CODES.has(check.errorCode ?? "")
                ? "unverified"
                : "failed",
            message: check.message,
            durationMs: check.durationMs,
            ...(check.errorCode ? { errorCode: check.errorCode } : {}),
          };
          await appendAuditLog(
            registryAuditPayload(req, {
              op: "probe_credentials_tested",
              trigger: "carry_over",
              fingerprint: to,
              kind: target.kind,
              host: target.host,
              port: target.port,
              user: cred.user,
              hasDatabase: !!cred.database,
              hasTenantId: !!cred.tenantId,
              ok: check.ok,
              durationMs: check.durationMs,
              ...(check.errorCode ? { errorCode: check.errorCode } : {}),
            }),
          );
        }
      } catch {
        verification = {
          status: "unverified",
          message: "Credential verification could not be completed.",
          durationMs: 0,
          errorCode: "VERIFICATION_ERROR",
        };
      }
      res.json({ ok: true, fingerprint: to, verification });
    }),
  );
}