import type { ParsedField, ParsedLoadStatement } from "./loadStatementParser";

export type ScriptCompositionKind =
  | "create"
  | "no_concatenate"
  | "explicit_concatenate"
  | "automatic_concatenate"
  | "review";

export interface ScriptCompositionDecision {
  statement: ParsedLoadStatement;
  kind: ScriptCompositionKind;
  finalFields: ParsedField[];
  finalSchema: readonly string[];
  effectiveTableName?: string;
  issueCode?: string;
  issueMessage?: string;
  /** True only when the statement may safely mutate the shared table state. */
  stateApplied: boolean;
  /** Monotonic effective-output version surrounding this statement mutation. */
  effectiveVersionBefore?: number;
  effectiveVersionAfter?: number;
}

export interface ScriptCompositionState {
  decisions: ScriptCompositionDecision[];
  byStatement: ReadonlyMap<ParsedLoadStatement, ScriptCompositionDecision>;
  finalTableSchemas: ReadonlyMap<string, readonly string[]>;
  finalTableVersions: ReadonlyMap<string, number>;
}

function outermostFields(statement: ParsedLoadStatement): ParsedField[] {
  const layers = statement.precedingProjectionLayers
    ?? (statement.precedingOuterFields ? [statement.precedingOuterFields] : []);
  return layers.length ? layers[layers.length - 1] : statement.fields;
}

function safeFinalSchema(statement: ParsedLoadStatement): {
  fields: ParsedField[];
  schema: string[];
  issue?: string;
} {
  const fields = outermostFields(statement);
  const layers = statement.precedingProjectionLayers
    ?? (statement.precedingOuterFields ? [statement.precedingOuterFields] : []);
  if (
    statement.selectAll ||
    statement.loadPrefix ||
    statement.mappingKey !== undefined ||
    statement.fields.some((field) =>
      field.projectionKind === "unsupported" || field.projectionKind === "wildcard"
    ) ||
    layers.some((layer) => layer.some((field) =>
      field.projectionKind === "unsupported" || field.projectionKind === "wildcard"
    )) ||
    fields.length === 0 ||
    fields.some((field) =>
      !field.alias ||
      field.projectionKind === "wildcard" ||
      field.projectionKind === "unsupported"
    )
  ) {
    return { fields, schema: [], issue: "composition_schema_unsupported" };
  }
  const schema = Array.from(new Set(fields.map((field) => field.alias))).sort();
  if (schema.length !== fields.length) {
    return { fields, schema, issue: "composition_schema_ambiguous" };
  }
  return { fields, schema };
}

function signature(schema: readonly string[]): string {
  return JSON.stringify(schema);
}

/**
 * Single conservative, stateful model of Qlik table composition. Consumers
 * must use these decisions rather than independently matching field lists.
 */
export function buildScriptCompositionState(
  statements: ParsedLoadStatement[],
): ScriptCompositionState {
  const definingCounts = new Map<string, number>();
  for (const statement of statements) {
    if (!statement.concatenateInto) {
      definingCounts.set(statement.tableName, (definingCounts.get(statement.tableName) ?? 0) + 1);
    }
  }

  const schemas = new Map<string, Set<string>>();
  const signatureOwners = new Map<string, Set<string>>();
  const tableSignatures = new Map<string, string>();
  const decisions: ScriptCompositionDecision[] = [];
  const byStatement = new Map<ParsedLoadStatement, ScriptCompositionDecision>();
  const versions = new Map<string, number>();

  const removeOwner = (name: string): void => {
    const old = tableSignatures.get(name);
    if (!old) return;
    const owners = signatureOwners.get(old);
    owners?.delete(name);
    if (owners?.size === 0) signatureOwners.delete(old);
    tableSignatures.delete(name);
  };
  const installOwner = (name: string): void => {
    const fields = schemas.get(name);
    if (!fields?.size) return;
    const key = signature(Array.from(fields).sort());
    const owners = signatureOwners.get(key) ?? new Set<string>();
    owners.add(name);
    signatureOwners.set(key, owners);
    tableSignatures.set(name, key);
  };
  const record = (decision: ScriptCompositionDecision): void => {
    decisions.push(decision);
    byStatement.set(decision.statement, decision);
  };

  for (const statement of statements) {
    const final = safeFinalSchema(statement);
    const review = (code: string, message: string): void => record({
      statement,
      kind: "review",
      finalFields: final.fields,
      finalSchema: final.schema,
      issueCode: code,
      issueMessage: message,
      stateApplied: false,
    });

    if (!statement.concatenateInto && (definingCounts.get(statement.tableName) ?? 0) !== 1) {
      review(
        "duplicate_table_label",
        `Table label "${statement.tableName}" is not unique; composition state was not changed`,
      );
      continue;
    }
    if (final.issue) {
      review(
        final.issue,
        `Final output schema for "${statement.tableName}" cannot be resolved conservatively`,
      );
      continue;
    }
    if (statement.concatenateInto === "<implicit>") {
      review(
        "implicit_concatenate_ambiguity",
        `Implicit CONCATENATE for "${statement.tableName}" has no explicit materialized target`,
      );
      continue;
    }

    if (statement.concatenateInto) {
      const target = statement.concatenateInto;
      if (!schemas.has(target)) {
        const caseMismatchedTarget = Array.from(schemas.keys()).find(
          (name) =>
            name.trim().normalize("NFKC").toLocaleLowerCase("en-US") ===
            target.trim().normalize("NFKC").toLocaleLowerCase("en-US"),
        );
        review(
          target === statement.tableName
            ? "concatenate_external_query_self_reference"
            : caseMismatchedTarget
              ? "concatenate_target_case_mismatch"
              : "concatenate_target_missing",
          target === statement.tableName
            ? `CONCATENATE target "${target}" resolves to the current query`
            : caseMismatchedTarget
              ? `CONCATENATE target "${target}" does not exactly match Qlik table identity; possible target: ${caseMismatchedTarget}`
            : `CONCATENATE target "${target}" does not name an existing table`,
        );
        continue;
      }
      removeOwner(target);
      const merged = schemas.get(target)!;
      for (const field of final.schema) merged.add(field);
      installOwner(target);
      record({
        statement,
        kind: "explicit_concatenate",
        finalFields: final.fields,
        finalSchema: final.schema,
        effectiveTableName: target,
        stateApplied: true,
        effectiveVersionBefore: versions.get(target) ?? 0,
        effectiveVersionAfter: (versions.get(target) ?? 0) + 1,
      });
      versions.set(target, (versions.get(target) ?? 0) + 1);
      continue;
    }

    if (!statement.noConcatenate) {
      const owners = Array.from(signatureOwners.get(signature(final.schema)) ?? []);
      if (owners.length === 1) {
        const target = owners[0];
        // The schemas are equal, but still reindex through the same mutation
        // path so subsequent explicit/automatic operations observe one state.
        removeOwner(target);
        const merged = schemas.get(target)!;
        for (const field of final.schema) merged.add(field);
        installOwner(target);
        record({
          statement,
          kind: "automatic_concatenate",
          finalFields: final.fields,
          finalSchema: final.schema,
          effectiveTableName: target,
          issueCode: "automatic_concatenate_ambiguity",
          issueMessage:
            `Equivalent final output schema for "${statement.tableName}" automatically concatenates with "${target}"`,
          stateApplied: true,
          effectiveVersionBefore: versions.get(target) ?? 0,
          effectiveVersionAfter: (versions.get(target) ?? 0) + 1,
        });
        versions.set(target, (versions.get(target) ?? 0) + 1);
        continue;
      }
      if (owners.length > 1) {
        review(
          "automatic_concatenate_ambiguity",
          `Equivalent final output schema for "${statement.tableName}" matches multiple existing tables`,
        );
        continue;
      }
    }

    schemas.set(statement.tableName, new Set(final.schema));
    installOwner(statement.tableName);
    record({
      statement,
      kind: statement.noConcatenate ? "no_concatenate" : "create",
      finalFields: final.fields,
      finalSchema: final.schema,
      effectiveTableName: statement.tableName,
      stateApplied: true,
      effectiveVersionBefore: versions.get(statement.tableName) ?? 0,
      effectiveVersionAfter: (versions.get(statement.tableName) ?? 0) + 1,
    });
    versions.set(statement.tableName, (versions.get(statement.tableName) ?? 0) + 1);
  }

  return {
    decisions,
    byStatement,
    finalTableSchemas: new Map(
      Array.from(schemas, ([name, fields]) => [name, Array.from(fields).sort()] as const),
    ),
    finalTableVersions: new Map(versions),
  };
}