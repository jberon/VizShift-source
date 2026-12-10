/**
 * Task #440 — REST/custom-connector loads.
 *
 * The confident subset (plain anonymous GET returning flat JSON or CSV,
 * endpoint visible in the script) becomes real Web.Contents M; everything
 * else becomes a manual-review flag that names the endpoint, method, and the
 * specific reason — never a bare "unsupported" shrug, and NEVER a fabricated
 * Sql.Database query (the pre-#440 silent-wrong bug this task also fixes).
 */
import { describe, it, expect } from "vitest";
import { parseLoadStatements } from "./loadStatementParser";
import { createParameterRegistry, emitPowerQueryM } from "./powerQueryEmitter";
import { analyzeLoadScriptFidelity } from "../conversion";

function emit(script: string) {
  const reg = createParameterRegistry();
  const stmts = parseLoadStatements(script);
  const out = stmts.map((s) => ({ stmt: s, emit: emitPowerQueryM(s, reg) }));
  return { reg, out };
}

describe("parser — CUSTOM CONNECT evidence capture", () => {
  it("captures provider/url/settings; never stores credential values", () => {
    const stmts = parseLoadStatements(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/countries?fields=name,capital;timeout=30;" XUserId is SECRETUSER XPassword is SECRETPASS;
      Countries:
      SQL SELECT "name", "capital", "__KEY_root" FROM JSON (wrap on) "root";
    `);
    expect(stmts).toHaveLength(1);
    const src = stmts[0].source;
    expect(src.kind).toBe("rest");
    expect(src.connectionName).toBe("api.example.org");
    const meta = src.rest!;
    expect(meta.connectStatement).toBe("custom");
    expect(meta.provider).toBe("QvRestConnector");
    // Qlik's connection-string rule: `;` separates settings even after a URL
    // (literal `;` in a URL must be %3B-encoded), so `timeout=30` is a
    // setting, not a URL tail. A `,` inside the URL value stays intact.
    expect(meta.url).toBe("https://api.example.org/v1/countries?fields=name,capital");
    expect(meta.hasCredentials).toBe(true);
    // Evidence carries booleans/key-names only — never the values.
    expect(JSON.stringify(meta)).not.toContain("SECRETUSER");
    expect(JSON.stringify(meta)).not.toContain("SECRETPASS");
    expect(meta.keyFields).toEqual(["__KEY_root"]);
  });

  it("a URL-splitting stray key is flagged (unrecognized setting), never a silent mangled URL", () => {
    // If a raw `;page=2` really was part of the URL, the split leaves an
    // unknown key `page` — that lands as a blocker, so the confident path
    // can never run against a silently truncated endpoint.
    const stmts = parseLoadStatements(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items?window;page=2;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    expect(stmts[0].source.rest!.unrecognizedKeys).toEqual(["page"]);
  });

  it("treats an unrecognized connection-string setting as evidence, not noise", () => {
    const stmts = parseLoadStatements(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/x;mysteryKnob=7;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    expect(stmts[0].source.rest!.unrecognizedKeys).toEqual(["mysteryknob"]);
  });

  it("Task #445 — keeps only the provably-safe leading header name per setting; values never stored", () => {
    // `Accept%application/json%X-Tenant%tenantSecret42` looks like two clean
    // pairs, but a raw % inside a value is indistinguishable from the pair
    // delimiter — later pairs are never inferred: leading name only.
    const stmts = parseLoadStatements(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/x;QueryHeaders=Accept%application/json%X-Tenant%tenantSecret42;SecurityHeaders=X-Api-Key%sekret99;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const meta = stmts[0].source.rest!;
    expect(meta.headerNames).toEqual(["Accept", "X-Api-Key"]);
    const json = JSON.stringify(meta);
    expect(json).not.toContain("application/json");
    expect(json).not.toContain("tenantSecret42");
    expect(json).not.toContain("sekret99");
  });

  it("Task #445 — a raw % inside a header value → leading name only, no value fragments", () => {
    // 3 segments: the name%value alternation is desynchronized, so only the
    // provably-safe leading segment is kept as a name.
    const stmts = parseLoadStatements(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/x;QueryHeaders=X-Api-Key%part1secret%part2secret;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const meta = stmts[0].source.rest!;
    expect(meta.headerNames).toEqual(["X-Api-Key"]);
    const json = JSON.stringify(meta);
    expect(json).not.toContain("part1secret");
    expect(json).not.toContain("part2secret");
  });

  it("Task #445 — raw-% value fragments that LOOK like header tokens are never promoted to names", () => {
    // Adversarial: 4 segments, every fragment token-shaped. Even-position
    // pair inference would surface "secretValueB" as a header name — the
    // parser must keep only the provably-safe leading segment.
    const stmts = parseLoadStatements(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/x;QueryHeaders=X-Api-Key%valuePartA%secretValueB%tailC;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const meta = stmts[0].source.rest!;
    expect(meta.headerNames).toEqual(["X-Api-Key"]);
    const json = JSON.stringify(meta);
    for (const frag of ["valuePartA", "secretValueB", "tailC"]) {
      expect(json).not.toContain(frag);
    }
  });

  it("Task #445 — non-token value fragments never become names either", () => {
    const stmts = parseLoadStatements(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/x;QueryHeaders=X-Api-Key%9aa%9bb%9cc;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const meta = stmts[0].source.rest!;
    expect(meta.headerNames).toEqual(["X-Api-Key"]);
    expect(JSON.stringify(meta)).not.toContain("9bb");
  });
});

describe("confident subset — real Web.Contents M", () => {
  it("plain anonymous GET + flat JSON → real M with URL parameter", () => {
    const { reg, out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/countries;timeout=30;addMissingAsNull=true;";
      Countries:
      SQL SELECT "name", "capital" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain('Json.Document(Web.Contents(#"');
    // addMissingAsNull=true in the connection → Qlik null-fills missing
    // fields, and the emitted M mirrors that exactly.
    expect(e.m).toContain("MissingField.UseNull");
    expect(e.m).toContain('"name"');
    expect(e.m).toContain('"capital"');
    // Single record and array responses both load (connector accepts both).
    expect(e.m).toContain("Value.Is(Source, type list)");
    // Endpoint is parameterized and the parameter is really registered.
    expect(e.parametersUsed).toHaveLength(1);
    const param = reg.list().find((p) => p.name === e.parametersUsed[0]);
    expect(param?.defaultValue).toBe("https://api.example.org/v1/countries");
    expect(e.m).not.toContain("Sql.Database");
  });

  it("quoted JSON keys with spaces survive intact (no bare-token truncation)", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/people;";
      People:
      SQL SELECT "first name", "last name" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain('"first name"');
    expect(e.m).toContain('"last name"');
    expect(e.m).not.toContain('"first"');
  });

  it("addMissingAsNull absent → strict FromRecords (a missing field fails loudly, like Qlik)", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/countries;";
      Countries:
      SQL SELECT "name", "capital" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    // Strict mode: explicit columns WITHOUT MissingField.UseNull — the Qlik
    // load fails on a missing field when addMissingAsNull is off, and so
    // must the converted refresh. Null-filling here would be approximation.
    expect(e.m).toContain('Table.FromRecords(Source, {"name", "capital"})');
    expect(e.m).not.toContain("MissingField.UseNull");
    expect(e.m.toLowerCase()).toContain("strict field matching");
  });

  it("addMissingAsNull=false → same strict mode, still convertible", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/countries;addMissingAsNull=false;";
      Countries:
      SQL SELECT "name" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).not.toContain("MissingField.UseNull");
  });

  it("deduplicates repeated physical REST inputs independently from aliases", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/data;";
      T: SQL SELECT "K" AS "A", "K" AS "B" FROM JSON (wrap on) "root";
    `);
    const m = out[0].emit.m;
    expect(m).toContain('Table.FromRecords(Source, {"K"})');
    expect(m).not.toContain('{"K", "K"}');
    expect(m).toContain('#"A" = Record.Field(row, "K")');
    expect(m).toContain('#"B" = Record.Field(row, "K")');
  });

  it.each([
    [true, 'Record.FieldOrDefault(row, "K", null)'],
    [false, 'Record.Field(row, "K")'],
  ])("filters on an unselected dependency before projecting a missing field (null mode %s)", (useNull, access) => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/data;addMissingAsNull=${useNull};";
      T: SQL SELECT "K" FROM JSON (wrap on) "root" WHERE FilterOnly = 'keep';
    `);
    const m = out[0].emit.m;
    expect(m).toContain(`Table.FromRecords(Source, {"K", "FilterOnly"}${useNull ? ", MissingField.UseNull" : ""})`);
    expect(m).toContain('Table.SelectRows(AsTable, each [FilterOnly] = "keep")');
    expect(m).toContain(access);
    expect(m.indexOf("Table.SelectRows")).toBeLessThan(m.indexOf("Projected ="));
  });

  it("selecting a connector-generated __KEY_ field blocks confidence — surrogate values can't be reproduced", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/countries;";
      Countries:
      SQL SELECT "name", "capital", "__KEY_root" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    // Qlik loads __KEY_root as a real column that downstream associations
    // (child REST tables, later joins) can depend on — a single statement
    // can't prove it unused, and Web.Contents can't reproduce the values.
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_synthetic_keys");
    expect(e.m).toContain("__KEY_root"); // named specifically in the flag
    expect(e.m).not.toMatch(/^\s+Source = Json\.Document/m); // no live query
  });

  it("CUSTOM CONNECT with no Provider blocks confidence — absence of evidence is not QvRestConnector", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "url=https://api.example.org/v1;";
      T:
      SQL SELECT "name" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_provider_missing");
    expect(e.m).not.toMatch(/^\s+Source = Json\.Document/m); // no live query
  });

  it("Provider matching is case-insensitive — QVRESTCONNECTOR still converts", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QVRESTCONNECTOR;url=https://api.example.org/v1;";
      T:
      SQL SELECT "name" FROM JSON (wrap on) "root";
    `);
    expect(out[0].emit.fidelity).toBe("real");
  });

  it("skipServerCertificateValidation blocks confidence — Web.Contents cannot skip validation", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1;skipServerCertificateValidation=true;";
      T:
      SQL SELECT "name" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_skips_cert_validation");
    // The rebuild recipe may reference Web.Contents in COMMENTS, but the
    // live query must be the honest one-row stub, not a real fetch.
    expect(e.m).not.toMatch(/^\s+Source = Json\.Document/m);
    expect(e.m).toContain("#table(");
  });

  it("skipServerCertificateValidation=false stays convertible", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1;skipServerCertificateValidation=false;";
      T:
      SQL SELECT "name" FROM JSON (wrap on) "root";
    `);
    expect(out[0].emit.fidelity).toBe("real");
  });

  it("allowResponseHeaders blocks confidence — header-derived fields are invisible to a body parse", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1;allowResponseHeaders=true;";
      T:
      SQL SELECT "name" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_response_headers");
  });

  it("addMissingAsNull with an unparseable value blocks confidence", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/countries;addMissingAsNull=maybe;";
      Countries:
      SQL SELECT "name" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_unrecognized_setting");
    expect(e.m).toContain("addmissingasnull");
  });

  it("quoted source AS quoted alias survives intact (spaces + dots, renamed in M)", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/people;";
      People:
      SQL SELECT "first name" AS "Display Name", "unit.price" AS UnitPrice FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    // Projection pulls the REAL JSON keys...
    expect(e.m).toContain('Table.FromRecords(Source, {"first name", "unit.price"})');
    // ...then renames to the Qlik aliases.
    expect(e.m).toContain('"Display Name"');
    expect(e.m).toContain('"UnitPrice"');
    expect(e.m).not.toContain('"first"');
    expect(e.m).not.toContain('"unit"');
  });

  it("SELECT * JSON → schema from feed, honestly commented", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;";
      Items:
      SQL SELECT * FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain("Table.FromRecords(Source)");
    expect(e.m.toLowerCase()).toContain("ragged");
  });

  it("flat CSV response → Csv.Document with delimiter + header promotion", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/data.csv;responseType=csv;";
      Data:
      SQL SELECT "col_a", "col_b" FROM CSV (header on, delimiter ",") "CSV_source";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain('Csv.Document(Web.Contents(#"');
    expect(e.m).toContain('Delimiter=","');
    expect(e.m).toContain("Table.PromoteHeaders");
    expect(e.m).not.toContain("Json.Document");
    // addMissingAsNull absent → strict projection: a selected column missing
    // from the feed fails the refresh, exactly like the Qlik load would.
    expect(e.m).toContain('Record.Field(row, "col_a")');
    expect(e.m).toContain('Record.Field(row, "col_b")');
    expect(e.m).not.toContain("MissingField.UseNull");
  });

  it("CSV with addMissingAsNull=true → projection null-fills instead of failing", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/data.csv;responseType=csv;addMissingAsNull=true;";
      Data:
      SQL SELECT "col_a", "col_b" FROM CSV (header on, delimiter ",") "CSV_source";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    // The CSV path must mirror the mode too — review caught it staying
    // strict while JSON honored UseNull.
    expect(e.m).toContain('Record.FieldOrDefault(row, "col_a", null)');
    expect(e.m).toContain('Record.FieldOrDefault(row, "col_b", null)');
  });

  it("WITH CONNECTION secrets never reach the emitted M — values redacted, names kept", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/q;";
      T:
      SQL SELECT "x" FROM JSON (wrap on) "root" WITH CONNECTION (URL "https://api.example.org/q2", HTTPHEADER "X-Token" "tok-abc-123", QUERY "apikey" "sekretq", BODY "grant=stuff&code=bodysecret");
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_with_connection");
    // The ENTIRE emitted M — including the preserved original statement —
    // must never contain the secret values...
    expect(e.m).not.toContain("tok-abc-123");
    expect(e.m).not.toContain("sekretq");
    expect(e.m).not.toContain("bodysecret");
    // ...but keeps keyword + header/query NAMES so the analyst knows what
    // to re-create, and marks the removals explicitly.
    expect(e.m).toContain("X-Token");
    expect(e.m).toContain("apikey");
    expect(e.m).toContain("«redacted»");
  });

  it("WITH CONNECTION under a SQL-inferred connection still routes to the REST path (no fabricated SQL, no leak)", () => {
    const { out } = emit(`
      LIB CONNECT TO 'PROD_SQL';
      T:
      SQL SELECT x FROM sometable WITH CONNECTION (HTTPHEADER "X-Token" "tok-abc-123");
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_with_connection");
    expect(e.m).not.toContain("Sql.Database");
    expect(e.m).not.toContain("tok-abc-123");
  });

  it("WITH CONNECTION carrying ONLY a literal URL override is honored, not flagged", () => {
    const { reg, out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/base;";
      O:
      SQL SELECT "x" FROM JSON (wrap on) "root" WITH CONNECTION (URL "https://api.example.org/override");
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    const param = reg.list().find((p) => p.name === e.parametersUsed[0]);
    expect(param?.defaultValue).toBe("https://api.example.org/override");
  });

  it("two endpoints on the same host get DISTINCT URL parameters", () => {
    const { reg, out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/a;";
      A: SQL SELECT * FROM JSON (wrap on) "root";
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/b;";
      B: SQL SELECT * FROM JSON (wrap on) "root";
    `);
    const [pa] = out[0].emit.parametersUsed;
    const [pb] = out[1].emit.parametersUsed;
    expect(pa).toBeTruthy();
    expect(pb).toBeTruthy();
    expect(pa).not.toBe(pb);
    expect(reg.list().find((p) => p.name === pa)?.defaultValue).toBe("https://api.example.org/a");
    expect(reg.list().find((p) => p.name === pb)?.defaultValue).toBe("https://api.example.org/b");
  });
});

describe("flagged path — specifics, never approximation", () => {
  it("LIB CONNECT REST connection → flagged with the connection object named, endpoint honestly unknown", () => {
    const { out } = emit(`
      LIB CONNECT TO 'REST_Countries';
      Countries:
      SQL SELECT "name", "__KEY_root" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_endpoint_not_in_script");
    expect(e.m).toContain('"REST_Countries"');
    expect(e.m).toContain("not visible in the script");
    expect(e.m).not.toContain("Sql.Database");
    expect(e.m).not.toContain("Web.Contents(#\""); // no fabricated live query
  });

  it("REGRESSION: REST-shaped SELECT under a non-REST-named connection is never a fabricated Sql.Database", () => {
    // Pre-#440 bug: LIB CONNECT TO 'WarehouseData' inferred sql_server, and
    // the REST master-table SELECT emitted a REAL Sql.Database query against
    // a table literally named "JSON" — silent-wrong. The __KEY_/FROM JSON
    // shape must win over the kind inference.
    const { out } = emit(`
      LIB CONNECT TO 'WarehouseData';
      Master:
      SQL SELECT "__KEY_root", "name" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.m).not.toContain("Sql.Database");
    expect(e.reason).toContain("rest_endpoint_not_in_script");
    expect(e.m).toContain('"WarehouseData"');
  });

  it("SQL-shaped SELECT under a REST connection → flagged both ways, nothing fabricated", () => {
    const { out } = emit(`
      LIB CONNECT TO 'REST_Countries';
      T:
      SQL SELECT id, name FROM dbo.Customers;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_select_shape_unrecognized");
    expect(e.m).toContain("dbo.Customers");
    expect(e.m).not.toContain("Sql.Database");
  });

  it("plain-named connection + plain SQL still converts as SQL (no REST false positive)", () => {
    const { out } = emit(`
      LIB CONNECT TO 'Restore_DB';
      T:
      SQL SELECT id FROM dbo.Backups;
    `);
    // "Restore_DB" tokenizes to ["restore","db"] — no rest/api token.
    expect(out[0].emit.fidelity).toBe("real");
    expect(out[0].emit.m).toContain("Sql.Database");
  });

  it("auth + pagination + POST + headers + body + unknown setting → every blocker named, no credential values leak", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;method=POST;authSchema=ntlm;PaginationType=offset;QueryHeaders=X-Api-Key%sekretHeaderValue9;bodyContent=payload123;mysteryKnob=7;" XUserId is SECRETUSER XPassword is SECRETPASS;
      Flagged:
      SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    for (const code of [
      "rest_method_not_get",
      "rest_authenticated",
      "rest_pagination",
      "rest_custom_headers",
      "rest_body_present",
      "rest_unrecognized_setting",
    ]) {
      expect(e.reason).toContain(code);
    }
    // Endpoint + method named so the analyst knows exactly what to rebuild.
    expect(e.m).toContain("https://api.example.org/v2");
    expect(e.m).toContain("POST");
    expect(e.m).toContain("offset");
    // Task #445 — ntlm maps to the Windows credential type, with the dialog named.
    expect(e.m).toContain("Windows credential type");
    expect(e.m).toContain("Data source settings");
    // Task #445 — the header NAME is guidance (which header to re-create);
    // its VALUE (and every other value) never leaks into the emitted M.
    expect(e.m).toContain("X-Api-Key");
    expect(e.m).not.toContain("sekretHeaderValue9");
    expect(e.m).not.toContain("SECRETUSER");
    expect(e.m).not.toContain("SECRETPASS");
    expect(e.m).not.toContain("payload123");
    // Feed is authenticated (ntlm), so the anonymous API-key-header advice
    // (Web API / ApiKeyName) must NOT ride along on the header line.
    expect(e.m).not.toContain("ApiKeyName");
    // The registered URL parameter is referenced by the rebuild recipe.
    expect(e.parametersUsed).toHaveLength(1);
    expect(e.m).toContain(`#"${e.parametersUsed[0]}"`);
  });

  it("nested/child JSON tables → flagged with the table path and child-link fields named", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/orders;";
      Items:
      SQL SELECT "__FK_items", "price" FROM JSON (wrap on) "root"."items" PK "__KEY_items";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_nested_structure");
    expect(e.m).toContain("root.items");
    expect(e.m).toContain("__FK_items");
  });

  it("XML response → flagged with an Xml.Tables starting point", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/feed.xml;";
      Feed:
      SQL SELECT "title" FROM XML "rss"."channel";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_xml_response");
    expect(e.m).toContain("Xml.Tables");
  });

  it("translatable WHERE on a REST SELECT runs before final projection", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;";
      T:
      SQL SELECT "a" FROM JSON (wrap on) "root" WHERE FilterOnly > 1;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.m).toContain("Table.SelectRows(AsTable");
    expect(e.m).toContain("[FilterOnly] > 1");
    expect(e.m).toContain('Record.Field(row, "a")');
    expect(e.m).not.toContain('Record.Field(row, "FilterOnly")');
    expect(e.m.indexOf("Table.SelectRows")).toBeLessThan(e.m.indexOf(", Projected ="));
  });

  it("WITH CONNECTION beyond a literal URL → flagged with the override keywords (names only)", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/q;";
      T:
      SQL SELECT "a" FROM JSON (wrap on) "root" WITH CONNECTION (QUERY "page" "2", HTTPHEADER "X-Token" "tok-abc-123");
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_with_connection");
    expect(e.m).toContain("QUERY");
    expect(e.m).toContain("HTTPHEADER");
    // Blocker detail carries keyword NAMES only, not the values.
    const detailLines = e.m.split("\n").filter((l) => l.includes("rest_with_connection"));
    expect(detailLines.join(" ")).not.toContain("tok-abc-123");
  });

  it("non-REST custom provider (e.g. Salesforce) → flagged as provider-specific", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvSalesforceConnector;url=https://example.my.salesforce.com;";
      SF:
      SQL SELECT Id, Name FROM Account;
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_non_rest_provider");
    expect(e.m).toContain("QvSalesforceConnector");
    expect(e.m).not.toContain("Sql.Database");
  });

  it("responseType vs FROM format disagreement → flagged, no side trusted", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/data;responseType=json;";
      T:
      SQL SELECT "a" FROM CSV (header on, delimiter ",") "CSV_source";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_format_mismatch");
  });

  it("no CONNECT statement at all → honest unknown-endpoint flag", () => {
    const { out } = emit(`
      Orphan:
      SQL SELECT "a", "__KEY_root" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_endpoint_not_in_script");
    expect(e.m).toContain("no CONNECT statement");
  });
});

describe("Task #445 — exact Power BI credential guidance for authenticated feeds", () => {
  it("basic → Basic credential type, in the Data source settings dialog", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;authSchema=basic;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_authenticated");
    expect(e.m).toContain("basic authentication");
    expect(e.m).toContain("Basic credential type");
    expect(e.m).toContain("Data source settings");
  });

  it("useWindowsAuth=true (no authSchema) → Windows credential type", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;useWindowsAuth=true;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.reason).toContain("rest_authenticated");
    expect(e.m).toContain("windows authentication");
    expect(e.m).toContain("Windows credential type");
  });

  it("digest → honest 'no Digest credential type', Basic fallback suggested", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;authSchema=digest;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.reason).toContain("rest_authenticated");
    expect(e.m).toContain("no Digest credential type");
    expect(e.m).toContain("pick Basic");
  });

  it("unknown scheme → honest no-direct-equivalent guidance, dialog still named", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;authSchema=oauth2;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.reason).toContain("rest_authenticated");
    expect(e.m).toContain('"oauth2" has no direct Power BI Web credential equivalent');
    expect(e.m).toContain("Data source settings");
  });

  it("stored credentials without a scheme → check-the-connection guidance, no leak", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;" XUserId is HUSHUSER XPassword is HUSHPASS;
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.reason).toContain("rest_authenticated");
    expect(e.m).toContain("stored credentials");
    expect(e.m).toContain("matching credential type");
    expect(e.m).not.toContain("HUSHUSER");
    expect(e.m).not.toContain("HUSHPASS");
  });

  it("anonymous + API-key header → header named, Web API vs re-created-header choice, value never copied", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;QueryHeaders=X-Api-Key%sekretApiKey42;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("manual_review");
    expect(e.reason).toContain("rest_custom_headers");
    // No credential material and no non-anonymous schema → NOT rest_authenticated;
    // the credential story lives entirely on the header line.
    expect(e.reason).not.toContain("rest_authenticated");
    expect(e.m).toContain("X-Api-Key");
    expect(e.m).toContain("Web API credential type");
    expect(e.m).toContain("ApiKeyName");
    expect(e.m).toContain("report parameter");
    expect(e.m).not.toContain("sekretApiKey42");
  });

  it("raw-% header value fragments never reach the emitted M, even when token-shaped", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v2;QueryHeaders=X-Api-Key%valuePartA%secretValueB%tailC;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.reason).toContain("rest_custom_headers");
    expect(e.m).toContain("X-Api-Key");
    for (const frag of ["valuePartA", "secretValueB", "tailC"]) {
      expect(e.m).not.toContain(frag);
    }
  });
});

describe("Task #444 — paginated REST feeds", () => {
  describe("parser evidence capture", () => {
    it("captures companion settings with exact keys/values; consumed keys never land in unrecognizedKeys", () => {
      const stmts = parseLoadStatements(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;pagination_start_parameter_name=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;paginationStartPassViaHeader=true;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const meta = stmts[0].source.rest!;
      expect(meta.paginationType).toBe("offset");
      const ev = meta.pagination!;
      // Underscore and camelCase spellings normalize onto the same concepts;
      // the ORIGINAL (lowercased) key is kept so flags can name it verbatim.
      expect(ev.settings.startParamName).toEqual({ key: "pagination_start_parameter_name", value: "offset" });
      expect(ev.settings.countParamName).toEqual({ key: "paginationcountparametername", value: "limit" });
      expect(ev.settings.countInitialValue).toEqual({ key: "paginationcountinitialvalue", value: "100" });
      expect(ev.viaHeaderKeys).toEqual(["paginationstartpassviaheader"]);
      expect(ev.conflictingKeys).toEqual([]);
      // Recognized pagination vocabulary is evidence, not noise.
      expect(meta.unrecognizedKeys).toEqual([]);
    });

    it("no pagination keys at all → no evidence object", () => {
      const stmts = parseLoadStatements(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      expect(stmts[0].source.rest!.pagination).toBeUndefined();
    });

    it("two spellings disagreeing on the same concept → both keys recorded as conflicting", () => {
      const stmts = parseLoadStatements(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=offset;paginationStartParam=start_index;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const ev = stmts[0].source.rest!.pagination!;
      expect(ev.conflictingKeys).toContain("paginationstartparametername");
      expect(ev.conflictingKeys).toContain("paginationstartparam");
    });

    it("an explicit pass-via-header=false is NOT header transport", () => {
      const stmts = parseLoadStatements(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartPassViaHeader=false;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      expect(stmts[0].source.rest!.pagination).toBeUndefined();
    });
  });

  describe("offset style — real List.Generate loop", () => {
    const offsetScript = (csExtra: string) => `
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/items;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;${csExtra}";
      Items:
      SQL SELECT "id", "name" FROM JSON (wrap on) "root";
    `;

    it("complete offset settings → real paging loop, parameterized on the URL parameter", () => {
      const { reg, out } = emit(offsetScript(""));
      const e = out[0].emit;
      expect(e.fidelity).toBe("real");
      expect(e.reason).toBe("rest_web_contents_paginated");
      // The canonical loop: state record carries next offset + fetched rows.
      expect(e.m).toContain("PageSize = 100");
      expect(e.m).toContain("FetchPage = (start as number)");
      expect(e.m).toContain('[Query = [#"offset" = Text.From(start), #"limit" = Text.From(PageSize)]]');
      expect(e.m).toContain("Pages = List.Generate(");
      expect(e.m).toContain("() => [Start = 0, Rows = FetchPage(Start)]");
      expect(e.m).toContain("each List.Count([Rows]) > 0");
      expect(e.m).toContain("each [Start = [Start] + PageSize, Rows = FetchPage(Start)]");
      expect(e.m).toContain("AllRows = List.Combine(Pages)");
      // Strict column matching (no addMissingAsNull in the connection).
      expect(e.m).toContain('AsTable = Table.FromRecords(AllRows, {"id", "name"})');
      expect(e.m).not.toContain("MissingField.UseNull");
      expect(e.m).not.toContain("Sql.Database");
      // Same P_<host>_Url parameter contract as the single-page path.
      expect(e.parametersUsed).toHaveLength(1);
      expect(e.m).toContain(`Web.Contents(#"${e.parametersUsed[0]}"`);
      const param = reg.list().find((p) => p.name === e.parametersUsed[0]);
      expect(param?.defaultValue).toBe("https://api.example.org/v1/items");
      // Header documents the style, the mirrored keys, and the stop rule.
      expect(e.m).toContain("offset pagination");
      expect(e.m).toContain("paginationstartparametername=offset");
      expect(e.m).toContain("stops at the first empty page");
    });

    it("explicit start value carries into the loop's first request", () => {
      const { out } = emit(offsetScript("paginationStartInitialValue=200;"));
      const e = out[0].emit;
      expect(e.fidelity).toBe("real");
      expect(e.m).toContain("() => [Start = 200, Rows = FetchPage(Start)]");
      expect(e.m).toContain('"offset" starts at 200 and advances by 100 per request');
    });

    it("addMissingAsNull=true carries into the paginated Table.FromRecords", () => {
      const { out } = emit(offsetScript("addMissingAsNull=true;"));
      const e = out[0].emit;
      expect(e.fidelity).toBe("real");
      expect(e.m).toContain('Table.FromRecords(AllRows, {"id", "name"}, MissingField.UseNull)');
    });

    it("data-indicator path that IS the row list (the SELECT's own table path) → convertible, equivalence documented", () => {
      // Indicator "root" = the element the SELECT reads rows from. Presence/
      // emptiness of that element is exactly what the loop's empty-page stop
      // observes, so this is the ONE indicator configuration that is provably
      // the connector's own termination check.
      const { out } = emit(offsetScript("paginationDataIndicatorPath=root;"));
      const e = out[0].emit;
      expect(e.fidelity).toBe("real");
      expect(e.m).toContain("data-indicator");
      expect(e.m).toContain("(paginationdataindicatorpath=root) checks that same row list");
    });

    it("data-indicator path into an envelope (root/meta/hasMore) → flagged, not approximated", () => {
      // The flat conversion never sees root/meta/hasMore — honoring the
      // empty-page stop instead could truncate silently or loop forever.
      const { out } = emit(offsetScript("paginationDataIndicatorPath=root/meta/hasMore;"));
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_pagination");
      expect(e.m).toContain("paginationdataindicatorpath=root/meta/hasMore");
      expect(e.m).toContain("not the row list the SELECT reads (root)");
    });

    it("data-indicator path naming a sibling element (items) → flagged", () => {
      const { out } = emit(offsetScript("paginationDataIndicatorPath=items;"));
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_pagination");
      expect(e.m).toContain("paginationdataindicatorpath=items");
    });
  });

  describe("loop semantics against representative payload sequences", () => {
    // Executable mirror of the emitted M loop: FetchPage wraps Json.Document
    // (null → {}, list → as-is, record → one-element list) and the loop stops
    // at the first empty page. Running the same semantics in JS against
    // fixture payloads proves termination + row totals for the shapes the
    // converter ACCEPTS, and demonstrates concretely why envelope shapes must
    // be flagged (wrong rows AND no termination) — the emitter tests above
    // prove those shapes never reach this loop.
    function simulateLoop(pagesByRequest: unknown[], maxRequests: number) {
      let requests = 0;
      const fetchPage = (ordinal: number): unknown[] => {
        requests++;
        const raw = pagesByRequest[Math.min(ordinal, pagesByRequest.length - 1)];
        if (raw === null || raw === undefined) return [];
        return Array.isArray(raw) ? raw : [raw];
      };
      const rows: unknown[] = [];
      let ordinal = 0;
      let current = fetchPage(ordinal);
      while (current.length > 0 && requests < maxRequests) {
        rows.push(...current);
        ordinal++;
        current = fetchPage(ordinal);
      }
      return { rows, requests, terminated: current.length === 0 };
    }

    it("flat pages then an empty page → all rows combined, loop terminates", () => {
      const r = simulateLoop([[{ id: 1 }, { id: 2 }], [{ id: 3 }], []], 100);
      expect(r.terminated).toBe(true);
      expect(r.rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
      expect(r.requests).toBe(3);
    });

    it("null first response → zero rows, immediate termination", () => {
      const r = simulateLoop([null], 100);
      expect(r.terminated).toBe(true);
      expect(r.rows).toEqual([]);
      expect(r.requests).toBe(1);
    });

    it("envelope with an empty data array is the shape the flag exists for: wrong rows + no termination", () => {
      // A nonempty envelope whose data array is EMPTY: the flat loop would
      // wrap each envelope object as a "row" and the page never reads empty —
      // silent wrong output AND an unbounded loop. This exact configuration
      // (indicator pointing into the envelope) is therefore rejected at
      // assessment time — see the root/meta/hasMore flag test above.
      const envelope = { data: [], total: 100, hasMore: false };
      const r = simulateLoop([envelope, envelope], 25);
      expect(r.terminated).toBe(false); // hits the request cap, never a natural stop
      expect(r.rows.every((row) => row === envelope)).toBe(true); // envelopes, not data rows
    });
  });

  describe("page-number style — real List.Generate loop", () => {
    it("page + size pair → loop advancing by 1 with the size riding every request", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/people;PaginationType=NextPage;paginationNextPageParameterName=page;paginationNextPageInitialValue=1;paginationPageSizeParameterName=per_page;paginationPageSizeInitialValue=50;";
        People:
        SQL SELECT "id" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("real");
      expect(e.m).toContain("PageSize = 50");
      expect(e.m).toContain("FetchPage = (page as number)");
      expect(e.m).toContain('[Query = [#"page" = Text.From(page), #"per_page" = Text.From(PageSize)]]');
      expect(e.m).toContain("() => [Page = 1, Rows = FetchPage(Page)]");
      expect(e.m).toContain("each [Page = [Page] + 1, Rows = FetchPage(Page)]");
      expect(e.m).toContain("page-number pagination");
    });

    it("page without a size pair → loop advancing by 1, no PageSize binding", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/people;PaginationType=page;paginationPageParameterName=p;paginationPageInitialValue=0;";
        People:
        SQL SELECT "id" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("real");
      expect(e.m).not.toContain("PageSize");
      expect(e.m).toContain('[Query = [#"p" = Text.From(page)]]');
      expect(e.m).toContain("() => [Page = 0, Rows = FetchPage(Page)]");
      expect(e.m).toContain("each [Page = [Page] + 1, Rows = FetchPage(Page)]");
    });

    it("missing first-page number → flagged: 0-based vs 1-based cannot be guessed", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/people;PaginationType=NextPage;paginationNextPageParameterName=page;";
        People:
        SQL SELECT "id" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_pagination");
      expect(e.m).toContain("page numbering starts at 0 for some APIs and 1 for others");
    });

    it("size parameter named without a value → flagged naming the half-pair", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/people;PaginationType=NextPage;paginationNextPageParameterName=page;paginationNextPageInitialValue=1;paginationPageSizeParameterName=per_page;";
        People:
        SQL SELECT "id" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("paginationpagesizeparametername=per_page names a page-size parameter but its value is missing");
    });
  });

  describe("still-flagged styles and gaps — named exactly", () => {
    it("offset with the page-size value missing → flagged with the missing key family named", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_pagination");
      expect(e.m).toContain("the page-size value is missing (no paginationCountInitialValue-style key)");
      // The keys that WERE seen are listed for the analyst.
      expect(e.m).toContain("paginationstartparametername=offset");
      expect(e.m).toContain("paginationcountparametername=limit");
    });

    it("non-integer page size → flagged naming the bad value", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=lots;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("paginationcountinitialvalue=lots is not a usable whole number");
    });

    it("nexturl → flagged as response-driven, naming the field path", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=NextUrl;nextUrlFieldPath=root/next;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_pagination");
      expect(e.m).toContain("pagination is configured (nexturl)");
      expect(e.m).toContain("nexturlfieldpath=root/next");
      expect(e.m).toContain("response-driven");
    });

    it("nexttoken → flagged as cursor-driven, naming the token keys", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=NextToken;nextTokenFieldPath=meta/next_token;paginationNextTokenParamName=cursor;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("pagination is configured (nexttoken)");
      expect(e.m).toContain("nexttokenfieldpath=meta/next_token");
      expect(e.m).toContain("paginationnexttokenparamname=cursor");
    });

    it("custom → flagged as WITH CONNECTION-driven", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=Custom;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("pagination is configured (custom)");
      expect(e.m).toContain("WITH CONNECTION overrides");
    });

    it("unknown style → flagged as unrecognized, style named", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=weird;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("pagination is configured (weird)");
      expect(e.m).toContain("does not recognize");
    });

    it("header-transported paging → flagged (only URL query parameters are auto-converted)", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=X-Start;paginationCountParameterName=X-Count;paginationCountInitialValue=100;paginationStartPassViaHeader=true;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("passed via request headers (paginationstartpassviaheader)");
    });

    it("total-records termination → flagged: envelope-based stop cannot be reproduced on a flat feed", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;paginationTotalRecordsPath=meta/total;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("total-record count from the response envelope (paginationtotalrecordspath=meta/total)");
    });

    it("paging parameter already in the endpoint URL → flagged (would be sent twice)", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items?limit=10;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain('already carries "limit" in its query string');
    });

    it("mixed-style settings → flagged naming the foreign key", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;paginationNextPageParameterName=page;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("paginationnextpageparametername=page belongs to a different pagination style");
    });

    it("conflicting duplicate spellings → flagged naming both keys", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=offset;paginationStartParam=start_index;paginationCountParameterName=limit;paginationCountInitialValue=100;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.m).toContain("duplicate settings disagree with each other (paginationstartparametername, paginationstartparam)");
    });

    it("companion settings without a paginationType → flagged as contradictory evidence", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;paginationStartParameterName=offset;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_pagination");
      expect(e.m).toContain("no paginationType is set");
    });

    it("CSV response + pagination → flagged (only JSON feeds get the loop)", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/report;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;";
        T: SQL SELECT "a" FROM CSV (header on, delimiter ",") "CSV_source";
      `);
      const e = out[0].emit;
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_pagination");
      expect(e.m).toContain("the response is CSV");
    });

    it("a pagination-ish key the converter cannot map stays a blocker (fail-closed)", () => {
      const { out } = emit(`
        CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;paginationFooBar=9;";
        T: SQL SELECT "a" FROM JSON (wrap on) "root";
      `);
      const e = out[0].emit;
      // The offset plan itself is fine — but the unmapped key is honest
      // evidence of settings the loop might not mirror, so no conversion.
      expect(e.fidelity).toBe("manual_review");
      expect(e.reason).toContain("rest_unrecognized_setting");
      expect(e.m).toContain("paginationfoobar");
    });
  });

  it("PaginationType=None stays on the single-page path (no loop)", () => {
    const { out } = emit(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/items;PaginationType=None;";
      T: SQL SELECT "a" FROM JSON (wrap on) "root";
    `);
    const e = out[0].emit;
    expect(e.fidelity).toBe("real");
    expect(e.reason).toBe("rest_web_contents");
    expect(e.m).not.toContain("List.Generate");
  });

  it("end-to-end: paginated confident load lands as a real rest_api row with its URL parameter", () => {
    const summary = analyzeLoadScriptFidelity(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/items;PaginationType=offset;paginationStartParameterName=offset;paginationCountParameterName=limit;paginationCountInitialValue=100;";
      Items:
      SQL SELECT "id", "name" FROM JSON (wrap on) "root";
    `);
    expect(summary.counts.real).toBe(1);
    expect(summary.counts.manualReview).toBe(0);
    const row = summary.dataSources.find((d) => d.type === "rest_api");
    expect(row).toBeTruthy();
    expect(row!.requiresManualCompletion).not.toBe(true);
    expect(row!.parameterNames?.length).toBe(1);
  });
});

describe("end-to-end report layer (what the UI + deployment manifest consume)", () => {
  it("confident REST load lands as a real rest_api data source with its URL parameter", () => {
    const summary = analyzeLoadScriptFidelity(`
      CUSTOM CONNECT TO "Provider=QvRestConnector;url=https://api.example.org/v1/countries;";
      Countries:
      SQL SELECT "name", "capital" FROM JSON (wrap on) "root";
    `);
    expect(summary.counts.real).toBe(1);
    expect(summary.counts.manualReview).toBe(0);
    const row = summary.dataSources.find((d) => d.type === "rest_api");
    expect(row).toBeTruthy();
    expect(row!.name).toBe("api.example.org");
    expect(row!.requiresManualCompletion).not.toBe(true);
    expect(row!.filePath).toBe("https://api.example.org/v1/countries");
    expect(row!.parameterNames?.length).toBe(1);
  });

  it("LIB-connect REST load lands as a manual-completion row with the specific reason", () => {
    const summary = analyzeLoadScriptFidelity(`
      LIB CONNECT TO 'REST_Countries';
      Countries:
      SQL SELECT "name", "__KEY_root" FROM JSON (wrap on) "root";
    `);
    expect(summary.counts.manualReview).toBe(1);
    // Non-real rows keep the synthetic manual-review identity (type "other" —
    // no pretend connection identity), but carry the REAL source kind and the
    // specific blocker codes so the UI and manifest can say WHY.
    const row = summary.dataSources.find((d) => d.kind === "rest");
    expect(row).toBeTruthy();
    expect(row!.type).toBe("other");
    expect(row!.name).toBe("Manual review: Countries");
    expect(row!.requiresManualCompletion).toBe(true);
    expect(row!.reason).toContain("rest_endpoint_not_in_script");
  });
});
