/**
 * Admin endpoints for managing the customer's AI provider credentials.
 *
 * Routes (all admin-only, all audited, all CSRF-protected via the
 * `X-Requested-With` requirement enforced globally on writes):
 *
 *   GET    /api/admin/ai-credentials           — non-secret status snapshot
 *   PUT    /api/admin/ai-credentials           — set provider + creds
 *   DELETE /api/admin/ai-credentials           — clear admin-stored creds
 *   POST   /api/admin/ai-credentials/test      — live ping using current creds
 *
 * Secrets are AES-256-GCM encrypted via `secretCrypto.ts` before
 * insertion. `value` returned from `GET` is intentionally a masked
 * preview only; the real key never leaves the server.
 *
 * Provider choice (`openai` | `azure_openai`) is stored as a plain
 * string in `app_settings/ai.provider`. Azure-specific connection
 * fields (endpoint, deployment, apiVersion, useManagedIdentity) are
 * stored plain because they are not secrets — only `azure.apiKey` is
 * encrypted. See `docs/ai-governance.md` § Azure OpenAI for the
 * threat-model rationale.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireRole } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { encryptSecret, decryptSecret, maskSecret } from "../services/secretCrypto";
import { getSecretSync } from "../services/secrets/provider";
import {
  getAiStatus,
  getAiProviderConfig,
  refreshStoredCredentials,
  pingAiProvider,
  type AiProviderName,
} from "../services/openaiClient";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";

const openaiPayload = z.object({
  provider: z.literal("openai"),
  apiKey: z
    .string()
    .trim()
    .min(20, "API key looks too short — paste the full secret.")
    .max(500, "API key is unexpectedly long."),
  baseUrl: z
    .string()
    .trim()
    .url("Base URL must be a valid URL (e.g. https://your-azure-openai.example/openai/v1)")
    .max(500)
    .optional()
    .or(z.literal("").transform(() => undefined)),
});

const azurePayload = z.object({
  provider: z.literal("azure_openai"),
  endpoint: z
    .string()
    .trim()
    .url("Endpoint must be the full Azure resource URL (e.g. https://my-aoai.openai.azure.com/)")
    .max(500),
  deployment: z.string().trim().min(1, "Deployment name is required.").max(120),
  apiVersion: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}(?:-preview)?$/, "API version must look like 2024-10-21 or 2024-12-01-preview.")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  useManagedIdentity: z.boolean().optional(),
  apiKey: z.string().trim().max(500).optional(),
});

const setCredentialsSchema = z
  .discriminatedUnion("provider", [openaiPayload, azurePayload])
  .superRefine((v, ctx) => {
    if (v.provider !== "azure_openai") return;
    if (!v.useManagedIdentity && !(v.apiKey && v.apiKey.length >= 20)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["apiKey"],
        message: "Provide either an API key (≥ 20 chars) or enable managed identity.",
      });
    }
  });

type SetCredentialsBody = z.infer<typeof setCredentialsSchema>;

async function buildStatusPayload() {
  const status = getAiStatus();
  const cfg = getAiProviderConfig();
  const stored = await storage.getAppSetting("openai.apiKey");
  const storedBaseUrl = await storage.getAppSetting("openai.baseUrl");
  const storedAzureKey = await storage.getAppSetting("azure.apiKey");

  let openaiKeyPreview: string | null = null;
  if (stored) {
    try {
      openaiKeyPreview = maskSecret(decryptSecret(stored.value));
    } catch {
      openaiKeyPreview = "•••• (unable to decrypt — re-save key)";
    }
  }
  let baseUrlPreview: string | null = null;
  if (storedBaseUrl) {
    try {
      baseUrlPreview = decryptSecret(storedBaseUrl.value);
    } catch {
      baseUrlPreview = null;
    }
  }
  let azureKeyPreview: string | null = null;
  if (storedAzureKey) {
    try {
      azureKeyPreview = maskSecret(decryptSecret(storedAzureKey.value));
    } catch {
      azureKeyPreview = "•••• (unable to decrypt — re-save key)";
    }
  }

  // Updated metadata reflects whichever provider's primary secret was
  // touched most recently.
  const meta =
    status.provider === "azure_openai" ? storedAzureKey ?? stored : stored;

  return {
    configured: status.configured,
    provider: status.provider,
    source: status.source,
    hasAdminOverride: status.hasAdminOverride,
    hasBaseUrl: status.hasBaseUrl,
    keyPreview:
      status.provider === "azure_openai" ? azureKeyPreview : openaiKeyPreview,
    baseUrl: baseUrlPreview,
    updatedAt: meta?.updatedAt?.toISOString() ?? null,
    updatedBy: meta?.updatedBy ?? null,
    envKeyPresent:
      status.provider === "azure_openai"
        ? !!getSecretSync("AZURE_OPENAI_API_KEY") ||
          !!getSecretSync("AZURE_OPENAI_USE_MANAGED_IDENTITY")
        : !!getSecretSync("OPENAI_API_KEY"),
    activeBaseUrl: cfg?.provider === "openai" ? cfg.baseURL ?? null : null,
    azure:
      status.provider === "azure_openai"
        ? {
            endpoint: status.azure?.endpoint ?? null,
            deployment: status.azure?.deployment ?? null,
            apiVersion: status.azure?.apiVersion ?? null,
            authKind: status.azure?.authKind ?? null,
          }
        : null,
  };
}

export function registerAiSettingsRoutes(app: Express): void {
  app.get(
    "/api/admin/ai-credentials",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json(await buildStatusPayload());
    }),
  );

  app.put(
    "/api/admin/ai-credentials",
    requireRole("admin"),
    validate(setCredentialsSchema),
    asyncHandler(async (req: Request, res: Response) => {
      const body = req.body as SetCredentialsBody;
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;

      // Persist provider choice first so a partial failure doesn't
      // leave the cache pointing at the wrong adapter.
      await storage.setAppSetting("ai.provider", body.provider, userId);

      let auditDetails: Record<string, unknown> = { provider: body.provider };

      if (body.provider === "openai") {
        await storage.setAppSetting(
          "openai.apiKey",
          encryptSecret(body.apiKey),
          userId,
        );
        if (body.baseUrl) {
          await storage.setAppSetting(
            "openai.baseUrl",
            encryptSecret(body.baseUrl),
            userId,
          );
        } else {
          await storage.deleteAppSetting("openai.baseUrl");
        }
        auditDetails = {
          ...auditDetails,
          hasBaseUrl: !!body.baseUrl,
          keyPreview: maskSecret(body.apiKey),
        };
      } else {
        // azure_openai
        await storage.setAppSetting("azure.endpoint", body.endpoint, userId);
        await storage.setAppSetting(
          "azure.deployment",
          body.deployment,
          userId,
        );
        if (body.apiVersion) {
          await storage.setAppSetting(
            "azure.apiVersion",
            body.apiVersion,
            userId,
          );
        } else {
          await storage.deleteAppSetting("azure.apiVersion");
        }
        await storage.setAppSetting(
          "azure.useManagedIdentity",
          body.useManagedIdentity ? "1" : "0",
          userId,
        );
        if (body.useManagedIdentity) {
          await storage.deleteAppSetting("azure.apiKey");
        } else if (body.apiKey) {
          await storage.setAppSetting(
            "azure.apiKey",
            encryptSecret(body.apiKey),
            userId,
          );
        }
        auditDetails = {
          ...auditDetails,
          endpoint: body.endpoint,
          deployment: body.deployment,
          apiVersion: body.apiVersion ?? null,
          authKind: body.useManagedIdentity ? "managed-identity" : "api-key",
          ...(body.apiKey && !body.useManagedIdentity
            ? { keyPreview: maskSecret(body.apiKey) }
            : {}),
        };
      }

      await refreshStoredCredentials();

      await storage.createAuditLog({
        userId: userId ?? undefined,
        action: "ai_credentials_updated",
        details: auditDetails,
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });

      res.json({ ok: true, ...(await buildStatusPayload()) });
    }),
  );

  app.delete(
    "/api/admin/ai-credentials",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;
      // Clear ALL provider-related app_settings so the next boot has a
      // clean slate regardless of which provider was last active.
      await storage.deleteAppSetting("openai.apiKey");
      await storage.deleteAppSetting("openai.baseUrl");
      await storage.deleteAppSetting("azure.endpoint");
      await storage.deleteAppSetting("azure.deployment");
      await storage.deleteAppSetting("azure.apiVersion");
      await storage.deleteAppSetting("azure.apiKey");
      await storage.deleteAppSetting("azure.useManagedIdentity");
      await storage.deleteAppSetting("ai.provider");
      await refreshStoredCredentials();
      await storage.createAuditLog({
        userId: userId ?? undefined,
        action: "ai_credentials_cleared",
        details: {},
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });
      res.json({ ok: true, ...(await buildStatusPayload()) });
    }),
  );

  app.post(
    "/api/admin/ai-credentials/test",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const cfg = getAiProviderConfig();
      if (!cfg) {
        return res.status(503).json({
          ok: false,
          code: "AI_NOT_CONFIGURED",
          message:
            "No AI credentials are active. Save a provider configuration first, or set the appropriate env vars.",
        });
      }
      const result = await pingAiProvider();
      if (result.ok) {
        return res.json({
          ok: true,
          provider: result.provider,
          source: cfg.source,
          baseUrl:
            cfg.provider === "openai"
              ? cfg.baseURL ?? null
              : `${cfg.endpoint.replace(/\/+$/, "")}/openai/deployments/${cfg.deployment}`,
          sampleModel:
            cfg.provider === "azure_openai"
              ? cfg.deployment
              : (result.sampleModel ?? null),
          message:
            cfg.provider === "azure_openai"
              ? `Azure OpenAI deployment ${cfg.deployment} responded successfully.`
              : "OpenAI responded successfully.",
        });
      }
      // The ping doesn't expose granular HTTP-status info, so map the
      // common shapes we recognize. Auth-flavored failures get 401;
      // everything else is 502.
      const looksAuth = /unauth|401|invalid.*key|forbidden|403/i.test(
        result.detail,
      );
      return res.status(looksAuth ? 401 : 502).json({
        ok: false,
        provider: result.provider,
        code: looksAuth ? "INVALID_KEY" : "UPSTREAM_ERROR",
        message: result.detail,
      });
    }),
  );
}

// Re-export for tests & other callers that want the union type.
export type { AiProviderName };
