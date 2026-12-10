import type { Expression, InsertExpression } from "@shared/schema";
import type { AppDatabase } from "../db";
import { returnAll, pageOffsetLimit } from "../db/sqlCompat";

function toExpression(r: any): Expression {
  return {
    id: r.id,
    jobId: r.job_id,
    name: r.name,
    qlikExpression: r.qlik_expression,
    daxExpression: r.dax_expression,
    expressionType: r.expression_type,
    translationStatus: r.translation_status,
    complexity: r.complexity,
    notes: r.notes,
    usageCount: r.usage_count,
    isReusable: r.is_reusable,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function expressionInsert(e: InsertExpression): any {
  const out: any = {
    name: e.name,
    qlik_expression: e.qlikExpression,
    expression_type: e.expressionType,
  };
  if (e.jobId !== undefined) out.job_id = e.jobId;
  if (e.daxExpression !== undefined) out.dax_expression = e.daxExpression;
  if (e.translationStatus !== undefined) out.translation_status = e.translationStatus;
  if (e.complexity !== undefined) out.complexity = e.complexity;
  if (e.notes !== undefined) out.notes = e.notes;
  if (e.usageCount !== undefined) out.usage_count = e.usageCount;
  if (e.isReusable !== undefined) out.is_reusable = e.isReusable;
  return out;
}

function expressionUpdate(updates: Partial<Expression>): any {
  const out: any = {};
  if (updates.jobId !== undefined) out.job_id = updates.jobId;
  if (updates.name !== undefined) out.name = updates.name;
  if (updates.qlikExpression !== undefined) out.qlik_expression = updates.qlikExpression;
  if (updates.daxExpression !== undefined) out.dax_expression = updates.daxExpression;
  if (updates.expressionType !== undefined) out.expression_type = updates.expressionType;
  if (updates.translationStatus !== undefined) out.translation_status = updates.translationStatus;
  if (updates.complexity !== undefined) out.complexity = updates.complexity;
  if (updates.notes !== undefined) out.notes = updates.notes;
  if (updates.usageCount !== undefined) out.usage_count = updates.usageCount;
  if (updates.isReusable !== undefined) out.is_reusable = updates.isReusable;
  return out;
}

export function createExpressionMethods(db: AppDatabase) {
  return {
    async getExpressions(opts?: { limit?: number; offset?: number }): Promise<Expression[]> {
      let q = db.selectFrom("expressions").selectAll().orderBy("created_at", "desc");
      if (opts?.limit != null) {
        q = pageOffsetLimit(q, opts.offset ?? 0, opts.limit);
      }
      const rows = await q.execute();
      return rows.map(toExpression);
    },

    async getExpressionsCount(): Promise<number> {
      const row = await db
        .selectFrom("expressions")
        .select(({ fn }) => [fn.countAll<number>().as("count")])
        .executeTakeFirst();
      return Number((row as any)?.count ?? 0);
    },

    async getExpression(id: string): Promise<Expression | undefined> {
      const row = await db
        .selectFrom("expressions")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toExpression(row) : undefined;
    },

    async getExpressionsByJob(jobId: string): Promise<Expression[]> {
      const rows = await db
        .selectFrom("expressions")
        .selectAll()
        .where("job_id", "=", jobId)
        .execute();
      return rows.map(toExpression);
    },

    async createExpression(expr: InsertExpression): Promise<Expression> {
      const row = await db
        .insertInto("expressions")
        .values(expressionInsert(expr))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toExpression(row);
    },

    async updateExpression(id: string, updates: Partial<Expression>): Promise<Expression | undefined> {
      const row = await db
        .updateTable("expressions")
        .set({ ...expressionUpdate(updates), updated_at: new Date() })
        .where("id", "=", id)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toExpression(row) : undefined;
    },

    async deleteExpression(id: string): Promise<void> {
      await db.deleteFrom("expressions").where("id", "=", id).execute();
    },
  };
}
