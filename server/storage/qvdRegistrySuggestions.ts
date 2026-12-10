/**
 * Storage layer for QVD registry auto-suggestions (Task #27).
 *
 * Persistence is dedup-aware: `bulkInsertSuggestions` filters out any
 * candidate whose signature already appears in `qvd_registry_suggestions`
 * (any state) OR whose normalized signature matches an existing
 * `qvd_source_registry` row. Returns the rows that were actually
 * inserted so the worker can audit how many new suggestions it added.
 */
import type { AppDatabase } from "../db";
import { returnAll } from "../db/sqlCompat";
import type {
  QvdRegistrySuggestion,
  InsertQvdRegistrySuggestion,
  QvdUpstreamKind,
  QvdUpstreamConfig,
  SuggestionStatus,
  SuggestionConfidence,
} from "@shared/schema";
import { computeSignature } from "../services/qvdSuggestionMiner";
import { canonicalDirPin, canonicalShaPin, normalizeQvdDir } from "@shared/qvdPatternMatch";
import { withOwnTransaction } from "./trxAware";

function toSuggestion(r: any): QvdRegistrySuggestion {
  return {
    id: r.id,
    filenamePattern: r.filename_pattern,
    upstreamKind: r.upstream_kind as QvdUpstreamKind,
    upstreamConfig: (r.upstream_config ? JSON.parse(r.upstream_config) : {}) as QvdUpstreamConfig,
    // Task #417 — STORE directory pin; null for bare STOREs + legacy rows.
    sourceDirPath: r.source_dir_path ?? null,
    sourceJobId: r.source_job_id ?? null,
    sourceLine: r.source_line ?? null,
    confidence: r.confidence as SuggestionConfidence,
    signature: r.signature,
    status: r.status as SuggestionStatus,
    reviewedBy: r.reviewed_by ?? null,
    reviewedAt: r.reviewed_at ?? null,
    createdAt: r.created_at,
  };
}

export function createQvdRegistrySuggestionsMethods(db: AppDatabase) {
  return {
    async listQvdRegistrySuggestions(
      status: SuggestionStatus = "pending",
    ): Promise<QvdRegistrySuggestion[]> {
      const rows = await db
        .selectFrom("qvd_registry_suggestions")
        .selectAll()
        .where("status", "=", status)
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toSuggestion);
    },

    async getQvdRegistrySuggestion(
      id: string,
    ): Promise<QvdRegistrySuggestion | undefined> {
      const row = await db
        .selectFrom("qvd_registry_suggestions")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toSuggestion(row) : undefined;
    },

    /**
     * Insert N candidates, skipping any whose signature is already known
     * (in either table). Returns only the rows we actually inserted.
     */
    async bulkInsertQvdRegistrySuggestions(
      candidates: InsertQvdRegistrySuggestion[],
    ): Promise<QvdRegistrySuggestion[]> {
      if (candidates.length === 0) return [];

      const sigs = Array.from(new Set(candidates.map((c) => c.signature)));

      // Existing suggestions with any of our signatures (any state).
      const existing = await db
        .selectFrom("qvd_registry_suggestions")
        .select("signature")
        .where("signature", "in", sigs)
        .execute();
      const known = new Set(existing.map((e) => e.signature));

      // Existing registry rows whose normalized signature matches.
      // NOTE: `computeSignature` lowercases + sorts the config keys
      // internally, so even if the registry row was hand-entered with
      // mixed-case server names ("DataWarehouse") it still produces the
      // same signature as the miner's normalized output ("datawarehouse").
      // This is the case-insensitive dedup contract — keep both call
      // sites going through `computeSignature` to preserve it.
      // Task #417: registry rows are signed WITH their dir pin AND without
      // it, so a dir-carrying candidate dedups against the pinned registry
      // row it would duplicate, and a dir-less candidate still dedups
      // against a row the admin accepted from a dir-carrying suggestion.
      const registryRows = await db
        .selectFrom("qvd_source_registry")
        .select([
          "filename_pattern",
          "upstream_kind",
          "upstream_config",
          "source_dir_path",
        ])
        .execute();
      for (const r of registryRows) {
        try {
          const cfg = (r.upstream_config ? JSON.parse(r.upstream_config) : {}) as QvdUpstreamConfig;
          const kind = r.upstream_kind as QvdUpstreamKind;
          known.add(computeSignature(r.filename_pattern, kind, cfg));
          const dirPin = (r as any).source_dir_path as string | null;
          if (dirPin) {
            known.add(computeSignature(r.filename_pattern, kind, cfg, dirPin));
          }
        } catch {
          // Corrupt JSON in an existing row shouldn't block fresh suggestions.
        }
      }

      const fresh = candidates.filter((c) => !known.has(c.signature));
      if (fresh.length === 0) return [];

      const inserted: QvdRegistrySuggestion[] = [];

      // Task #417 — signature-scheme migration for legacy rows. A dir-less
      // pending suggestion for the same (pattern, kind, config) is the SAME
      // analyst intent that mining re-observed, now with origin evidence:
      // upgrade that row in place (stamp the dir + the composite signature)
      // instead of inserting a near-duplicate the admin would see twice.
      // Only `pending` rows upgrade — accepted/dismissed rows are a
      // decision record and keep the signature the admin acted on.
      const legacyBySig = new Map<string, InsertQvdRegistrySuggestion[]>();
      for (const c of candidates) {
        if (!c.sourceDirPath || known.has(c.signature)) continue;
        const legacySig = computeSignature(
          c.filenamePattern,
          c.upstreamKind,
          c.upstreamConfig,
        );
        const list = legacyBySig.get(legacySig) ?? [];
        list.push(c);
        legacyBySig.set(legacySig, list);
      }
      const upgraded = new Set<string>();
      if (legacyBySig.size > 0) {
        const legacyRows = await db
          .selectFrom("qvd_registry_suggestions")
          .selectAll()
          .where("signature", "in", Array.from(legacyBySig.keys()))
          .where("status", "=", "pending")
          .execute();
        for (const row of legacyRows as any[]) {
          const matches = legacyBySig.get(row.signature);
          const c = matches?.[0];
          if (!c) continue;
          try {
            const updatedRow = await db
              .updateTable("qvd_registry_suggestions")
              .set({
                source_dir_path: c.sourceDirPath ?? null,
                signature: c.signature,
              } as any)
              .where("id", "=", row.id)
              .where("status", "=", "pending")
              .$call(returnAll)
              .executeTakeFirst();
            if (updatedRow) {
              upgraded.add(c.signature);
              inserted.push(toSuggestion(updatedRow));
            }
          } catch (err) {
            // Another worker may have upgraded the same row to the same
            // composite signature concurrently — the unique index rejects
            // ours; the insert loop below then dedups on that signature.
            if (!/UNIQUE|duplicate|2627|2601/i.test(String((err as Error)?.message))) {
              throw err;
            }
          }
        }
      }

      for (const c of fresh) {
        if (upgraded.has(c.signature)) continue;
        try {
          const row = await db
            .insertInto("qvd_registry_suggestions")
            .values({
              filename_pattern: c.filenamePattern,
              upstream_kind: c.upstreamKind,
              upstream_config: JSON.stringify(c.upstreamConfig ?? {}),
              source_dir_path: c.sourceDirPath ?? null,
              source_job_id: c.sourceJobId ?? null,
              source_line: c.sourceLine ?? null,
              confidence: c.confidence,
              signature: c.signature,
            } as any)
            .$call(returnAll)
            .executeTakeFirstOrThrow();
          inserted.push(toSuggestion(row));
        } catch (err) {
          // Race: another worker may have inserted the same signature
          // between our pre-check and our INSERT. The unique index
          // protects us; swallow and continue.
          if (!/UNIQUE|duplicate|2627|2601/i.test(String((err as Error)?.message))) {
            throw err;
          }
        }
      }
      return inserted;
    },

    /**
     * Atomically promote a pending suggestion: in a single DB
     * transaction we (a) flip the suggestion to `accepted` (gated by
     * `status='pending'` so a concurrent accept loses the race and
     * sees no rows updated), and (b) insert the registry row. Both
     * commit together or both roll back. Returns null when the
     * suggestion is no longer pending (caller surfaces 409).
     */
    async acceptQvdRegistrySuggestion(args: {
      suggestionId: string;
      payload: {
        filenamePattern: string;
        upstreamKind: QvdUpstreamKind;
        upstreamConfig: QvdUpstreamConfig;
        /** Task #417 — dir pin carried from the suggestion (or overridden). */
        sourceDirPath?: string | null;
        contentSha256?: string | null;
        notes?: string | null;
        createdBy?: string | null;
      };
      reviewedBy: string | null;
    }): Promise<
      | {
          suggestion: QvdRegistrySuggestion;
          entryId: string;
          alreadyExisted?: true;
          patternConflict?: true;
        }
      | null
    > {
      return await withOwnTransaction(db, async (trx) => {
        // Step 1: confirm the suggestion is still pending (race gate
        // shared with concurrent accepts/dismisses) without yet
        // mutating its status — we need to know whether a pattern
        // conflict will block creation BEFORE we transition state, so
        // a 409 conflict leaves the suggestion `pending` and the admin
        // can revisit it after editing the existing registry mapping.
        const current = await trx
          .selectFrom("qvd_registry_suggestions")
          .selectAll()
          .where("id", "=", args.suggestionId)
          .where("status", "=", "pending")
          .executeTakeFirst();
        if (!current) return null;

        // Step 2: signature dedup against live registry. Between
        // suggestion creation and accept, an admin (or another worker
        // via a different suggestion) could have inserted an
        // equivalent registry row. Task #417: signatures include the
        // dir pin, so "equivalent" means the same composite identity.
        const newSignature = computeSignature(
          args.payload.filenamePattern,
          args.payload.upstreamKind,
          args.payload.upstreamConfig,
          args.payload.sourceDirPath ?? null,
        );
        const existingRows = await trx
          .selectFrom("qvd_source_registry")
          .select([
            "id",
            "filename_pattern",
            "upstream_kind",
            "upstream_config",
            "source_dir_path",
            "content_sha256",
          ])
          .execute();
        for (const row of existingRows) {
          const cfg = (row as any).upstream_config
            ? JSON.parse((row as any).upstream_config)
            : {};
          const sig = computeSignature(
            (row as any).filename_pattern,
            (row as any).upstream_kind as QvdUpstreamKind,
            cfg as QvdUpstreamConfig,
            ((row as any).source_dir_path as string | null) ?? null,
          );
          if (sig === newSignature) {
            // The signature covers pattern/kind/config/dir but NOT the
            // fingerprint pin (suggestions are mined from scripts, which
            // have no hash — but the admin can override one in at accept
            // time). A same-signature row with a DIFFERENT hash pin is a
            // different composite identity: treating it as "already
            // exists" would silently discard the admin's requested pin.
            // Fall through and create the distinctly-pinned row instead.
            const existingHash =
              (((row as any).content_sha256 as string | null) ?? null)?.toLowerCase() ?? null;
            const requestedHash = args.payload.contentSha256?.toLowerCase() ?? null;
            if (existingHash !== requestedHash) continue;
            // Idempotent accept — equivalent registry row already
            // exists. Mark suggestion accepted and return that row's
            // id; the admin's intent ("accept this mapping") is fully
            // satisfied.
            const marked = await trx
              .updateTable("qvd_registry_suggestions")
              .set({
                status: "accepted",
                reviewed_by: args.reviewedBy,
                reviewed_at: new Date(),
              } as any)
              .where("id", "=", args.suggestionId)
              .where("status", "=", "pending")
              .$call(returnAll)
              .executeTakeFirst();
            if (!marked) return null;
            return {
              suggestion: toSuggestion(marked),
              entryId: (row as any).id,
              alreadyExisted: true as const,
            };
          }
          // Same composite identity (pattern + pins) but DIFFERENT
          // signature ⇒ semantic conflict (admin already mapped this
          // exact identity to a different upstream). The composite
          // unique index would otherwise 500. Task #417: the SAME
          // pattern with DIFFERENT pins is no longer a conflict — that
          // coexistence is exactly what composite identity is for.
          // Leave the suggestion PENDING so the admin can edit the
          // existing mapping and revisit, and surface patternConflict
          // for the route to translate into a 409.
          const samePattern =
            String((row as any).filename_pattern).toLowerCase() ===
            args.payload.filenamePattern.toLowerCase();
          const rowDir = ((row as any).source_dir_path as string | null) ?? null;
          const newDir = args.payload.sourceDirPath ?? null;
          const sameDirPin =
            (rowDir === null && newDir === null) ||
            (rowDir !== null &&
              newDir !== null &&
              normalizeQvdDir(rowDir) === normalizeQvdDir(newDir));
          const rowHash =
            (((row as any).content_sha256 as string | null) ?? null)?.toLowerCase() ?? null;
          const newHash = args.payload.contentSha256?.toLowerCase() ?? null;
          const sameHashPin = rowHash === newHash;
          if (samePattern && sameDirPin && sameHashPin) {
            return {
              suggestion: toSuggestion(current),
              entryId: (row as any).id,
              patternConflict: true as const,
            };
          }
        }

        // Step 3: no conflict — transition suggestion to accepted and
        // create the registry row atomically.
        const marked = await trx
          .updateTable("qvd_registry_suggestions")
          .set({
            status: "accepted",
            reviewed_by: args.reviewedBy,
            reviewed_at: new Date(),
          } as any)
          .where("id", "=", args.suggestionId)
          .where("status", "=", "pending")
          .$call(returnAll)
          .executeTakeFirst();
        if (!marked) return null;

        const created = await trx
          .insertInto("qvd_source_registry")
          .values({
            filename_pattern: args.payload.filenamePattern,
            upstream_kind: args.payload.upstreamKind,
            upstream_config: JSON.stringify(args.payload.upstreamConfig),
            // Same canonical-pin rule as every other registry write path —
            // the raw-column unique index only works if all writers agree.
            source_dir_path: canonicalDirPin(args.payload.sourceDirPath),
            content_sha256: canonicalShaPin(args.payload.contentSha256),
            notes: args.payload.notes ?? null,
            created_by: args.payload.createdBy ?? null,
          } as any)
          .$call(returnAll)
          .executeTakeFirstOrThrow();

        return { suggestion: toSuggestion(marked), entryId: (created as any).id };
      });
    },

    async markQvdRegistrySuggestion(
      id: string,
      status: "accepted" | "dismissed",
      reviewedBy: string | null,
    ): Promise<QvdRegistrySuggestion | undefined> {
      const row = await db
        .updateTable("qvd_registry_suggestions")
        .set({
          status,
          reviewed_by: reviewedBy,
          reviewed_at: new Date(),
        } as any)
        .where("id", "=", id)
        .where("status", "=", "pending")
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toSuggestion(row) : undefined;
    },
  };
}

export type QvdRegistrySuggestionsMethods = ReturnType<
  typeof createQvdRegistrySuggestionsMethods
>;
