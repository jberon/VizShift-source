import { z } from "zod";
import type { QvdUpstreamKind } from "@shared/schema";
import { normalizeFabricAuthMode } from "@shared/fabricProbeAuth";
import {
  isValidFingerprint,
  persistedProbeCredentialSchema,
} from "../../services/qvdProbeCredentials";

export const probeCredSetSchema = persistedProbeCredentialSchema
  .omit({ certificateNotAfter: true })
  .partial({ user: true, password: true })
  .extend({
    fingerprint: z.string().refine(isValidFingerprint, {
      message:
        "fingerprint must be '<kind>:<host>:<port>' or 'oracle:tns:<alias>:0'",
    }),
    serviceName: z.string().max(128).optional(),
  })
  .superRefine((val, ctx) => {
    const isFabric = val.fingerprint
      .trim()
      .toLowerCase()
      .startsWith("fabric_warehouse:");
    const mode = isFabric ? normalizeFabricAuthMode(val.authMode) : null;
    if (val.authMode && !isFabric) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["authMode"],
        message: "authMode applies only to fabric_warehouse fingerprints",
      });
    }
    if (val.certificatePem !== undefined && mode !== "certificate") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["certificatePem"],
        message:
          'certificatePem applies only to fabric_warehouse credentials with authMode "certificate"',
      });
    }
    if (mode !== "default_azure" && !val.user?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["user"],
        message: "user is required",
      });
    }
    if (mode === "certificate" || mode === "default_azure") {
      if (val.password) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["password"],
          message: `authMode "${mode}" stores no client secret — omit \`password\``,
        });
      }
    } else if (!val.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["password"],
        message: "password is required",
      });
    }
    if (mode === "certificate" && !(val.certificatePem ?? "").includes("-----BEGIN ")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["certificatePem"],
        message:
          'authMode "certificate" requires `certificatePem` — a PEM bundle containing the certificate and its private key',
      });
    }
  });

export type ProbeCredentialPayload = z.infer<typeof probeCredSetSchema>;

export const carryOverSchema = z.object({
  fromFingerprint: z.string().refine(isValidFingerprint, {
    message:
      "fromFingerprint must be '<kind>:<host>:<port>' or 'oracle:tns:<alias>:0'",
  }),
  toFingerprint: z.string().refine(isValidFingerprint, {
    message:
      "toFingerprint must be '<kind>:<host>:<port>' or 'oracle:tns:<alias>:0'",
  }),
});

export interface ProbeFingerprintTarget {
  kind: QvdUpstreamKind;
  host: string;
  port: number;
  oracleTnsName?: string;
}

/** Parse either the normal fingerprint or the Oracle TNS form exactly. */
export function parseProbeFingerprint(fp: string): ProbeFingerprintTarget | null {
  const tnsMatch = /^oracle:tns:([^:]+):0$/.exec(fp);
  if (tnsMatch) {
    return {
      kind: "oracle",
      oracleTnsName: tnsMatch[1],
      host: `tns:${tnsMatch[1]}`,
      port: 1521,
    };
  }
  const match = /^([a-z_]+):([^:]+):(\d+)$/.exec(fp);
  if (!match) return null;
  return {
    kind: match[1] as QvdUpstreamKind,
    host: match[2].toLowerCase(),
    port: Number(match[3]),
  };
}