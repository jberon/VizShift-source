/**
 * Task #412 — storage for QVD name-collision detection.
 *
 * `listQvdCollisionSignals` returns every job_qvd_index row that carries any
 * collision evidence (directory paths, upload content hash, or QVD header
 * table name). Grouping and the actual "is this a collision?" rules live in
 * server/services/qvdCollisionDetector.ts — this module only fetches and
 * normalizes rows, mirroring the qvdSupplyChain.ts split.
 *
 * `qvd_collision_dismissals` is one row per basename: an admin saying "I
 * looked at this evidence set and it's fine". The stored `signature` is the
 * detector's fingerprint of that evidence; the detector resurfaces the
 * warning when fresh evidence produces a different signature.
 */

import type { AppDatabase } from "../db";

export interface QvdCollisionSignalRow {
  jobId: string;
  jobName: string | null;
  isSampleData: boolean;
  relation: "store" | "ref";
  basename: string;
  basenameLower: string;
  /** Parsed dir_paths JSON; [] when NULL or unparseable (no evidence). */
  dirPaths: string[];
  contentSha256: string | null;
  qvdTableName: string | null;
}

export interface QvdCollisionDismissalRow {
  basenameLower: string;
  signature: string;
  dismissedBy: string | null;
  note: string | null;
  /** ISO timestamp (TEXT on sqlite, DATETIME2 on MSSQL — normalized here). */
  dismissedAt: string | null;
}

function toIso(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
}

export function createQvdCollisionMethods(db: AppDatabase) {
  return {
    async listQvdCollisionSignals(): Promise<QvdCollisionSignalRow[]> {
      const rows = await db
        .selectFrom("job_qvd_index as i")
        .leftJoin("conversion_jobs as j", "j.id", "i.job_id")
        .select([
          "i.job_id as job_id",
          "j.name as job_name",
          "j.is_sample_data as is_sample_data",
          "i.relation as relation",
          "i.basename as basename",
          "i.basename_lower as basename_lower",
          "i.dir_paths as dir_paths",
          "i.content_sha256 as content_sha256",
          "i.qvd_table_name as qvd_table_name",
        ])
        .where((eb) =>
          eb.or([
            eb("i.dir_paths", "is not", null),
            eb("i.content_sha256", "is not", null),
            eb("i.qvd_table_name", "is not", null),
          ]),
        )
        .execute();
      return (rows as any[]).map((r) => {
        let dirPaths: string[] = [];
        if (typeof r.dir_paths === "string" && r.dir_paths.length > 0) {
          try {
            const parsed = JSON.parse(r.dir_paths);
            if (Array.isArray(parsed)) {
              dirPaths = parsed.filter((d): d is string => typeof d === "string");
            }
          } catch {
            // Unparseable JSON = no directory evidence; never fail the read.
          }
        }
        return {
          jobId: r.job_id as string,
          jobName: (r.job_name as string | null) ?? null,
          isSampleData: Boolean(r.is_sample_data),
          relation: r.relation as "store" | "ref",
          basename: r.basename as string,
          basenameLower: r.basename_lower as string,
          dirPaths,
          contentSha256: (r.content_sha256 as string | null) ?? null,
          qvdTableName: (r.qvd_table_name as string | null) ?? null,
        };
      });
    },

    async listQvdCollisionDismissals(): Promise<QvdCollisionDismissalRow[]> {
      const rows = await db
        .selectFrom("qvd_collision_dismissals")
        .select(["basename_lower", "signature", "dismissed_by", "note", "dismissed_at"])
        .execute();
      return (rows as any[]).map((r) => ({
        basenameLower: r.basename_lower as string,
        signature: r.signature as string,
        dismissedBy: (r.dismissed_by as string | null) ?? null,
        note: (r.note as string | null) ?? null,
        dismissedAt: toIso(r.dismissed_at),
      }));
    },

    async upsertQvdCollisionDismissal(input: {
      basenameLower: string;
      signature: string;
      dismissedBy: string | null;
      note: string | null;
    }): Promise<void> {
      // Update-then-insert (jobQvdIndexSync.writeMarker pattern): works on
      // both providers without dialect-specific upsert syntax, and the
      // insert-race catch converges via UPDATE — but only counts as
      // converged when a row demonstrably exists, so a real constraint
      // failure still surfaces.
      const values = {
        signature: input.signature,
        dismissed_by: input.dismissedBy,
        note: input.note,
        dismissed_at: new Date(),
      };
      const updated = await db
        .updateTable("qvd_collision_dismissals")
        .set(values as any)
        .where("basename_lower", "=", input.basenameLower)
        .execute();
      const didUpdate =
        Array.isArray(updated) && updated.some((r: any) => Number(r?.numUpdatedRows ?? 0) > 0);
      if (didUpdate) return;
      try {
        await db
          .insertInto("qvd_collision_dismissals")
          .values({ basename_lower: input.basenameLower, ...values } as any)
          .execute();
      } catch (insertErr) {
        const converged = await db
          .updateTable("qvd_collision_dismissals")
          .set(values as any)
          .where("basename_lower", "=", input.basenameLower)
          .execute();
        const ok =
          Array.isArray(converged) &&
          converged.some((r: any) => Number(r?.numUpdatedRows ?? 0) > 0);
        if (!ok) throw insertErr;
      }
    },

    async deleteQvdCollisionDismissal(basenameLower: string): Promise<boolean> {
      const existing = await db
        .selectFrom("qvd_collision_dismissals")
        .select(["basename_lower"])
        .where("basename_lower", "=", basenameLower)
        .executeTakeFirst();
      if (!existing) return false;
      await db
        .deleteFrom("qvd_collision_dismissals")
        .where("basename_lower", "=", basenameLower)
        .execute();
      return true;
    },
  };
}
