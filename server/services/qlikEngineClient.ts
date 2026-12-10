/**
 * Task #128 — Qlik Engine API WebSocket/JSON-RPC client.
 *
 * Replaces the `unsupported` stub on `QlikSenseClient.evaluateMeasure`
 * (Task #106 deferred half) with a real hand-rolled JSON-RPC over
 * WebSocket implementation. We intentionally avoid `enigma.js` so the
 * dependency tree stays small (we'd otherwise pull in its schema
 * package + a generator) and so transport/auth failure modes are
 * mappable 1:1 onto the existing `EvaluatorReason` discriminated
 * union.
 *
 * Wire shape (Qlik Sense Engine API "Engine Service Protocol"):
 *
 *   1. Open WebSocket to wss://host/app/{appId}?Authorization=Bearer
 *   2. -> { jsonrpc, id:1, method:"OpenDoc", handle:-1,
 *           params:[appId] } -> { result: { qReturn: { qHandle: docH }}}
 *   3. -> { id:2, method:"CreateSessionObject", handle:docH,
 *           params:[{ qInfo, qHyperCubeDef:{
 *             qDimensions:[{qDef:{qFieldDefs:[d.field]}}, ...],
 *             qMeasures:[{qDef:{qDef:measureExpression}}],
 *             qInitialDataFetch:[{qTop:0,qLeft:0,qHeight:N,qWidth}]
 *           }}]}
 *      -> { result: { qReturn:{ qHandle: cubeH }}}
 *   4. -> { id:3, method:"GetHyperCubeData", handle:cubeH,
 *           params:["/qHyperCubeDef",[{qTop:0,qLeft:0,qHeight:N,qWidth}]]}
 *      -> { result: { qDataPages:[{ qMatrix:[ [cellRow], ... ]}]}}
 *   5. Cell shape: { qText, qNum, qElemNumber, qState }. Last column
 *      is the measure (qNum is the numeric value); preceding columns
 *      are the dimension cells in qDimensions order.
 *   6. -> { id:4, method:"DestroySessionObject", handle:docH, params:[id] }
 *   7. Close.
 *
 * Filtering: we use `qSelections` semantics by encoding the dimension
 * tuple into the cube row via `GetHyperCubeData`'s `qDimensions[i]`
 * selection. Qlik's hypercube already pivots one row per unique
 * dim-tuple, so for a single tuple lookup we send N=Math.max(1,
 * tupleHash%largePage) rows and scan the matrix for the matching
 * tuple. For the typical hospital case (dims have ≤ a few hundred
 * distinct values per fact) sampling N=1000 once and indexing the
 * resulting matrix in-memory is markedly cheaper than N=1 round-trips.
 *
 * For `evaluateMeasure(measure, dimTuple)` we go single-row per call:
 * we inline the dim tuple as a Qlik Set Analysis filter on the
 * measure expression itself —
 *   `=Sum({<Region={'East'}, Year={2024}>} Sales)`
 * which collapses the result set to one cell and avoids the matrix
 * scan entirely. This makes per-call latency O(WebSocket + Engine
 * eval) and trades correctness for legibility: numeric-typed dim
 * values are emitted unquoted; null is encoded as the empty Qlik
 * "missing" set.
 *
 * NEVER throws on transport/auth failure. Returns the same
 * `QlikSenseResult<T>` shape as the rest of `qlikSenseClient.ts` so
 * the comparator orchestrator can dispatch consistently.
 */
import WsClient from "ws";
type WsInstance = InstanceType<typeof WsClient>;

export interface QlikEngineConfig {
  /**
   * Engine API endpoint root, e.g. `wss://qlik.example.local`.
   * Must use `wss://` in production; `ws://` accepted for dev/CI.
   */
  wsUrl: string;
  /**
   * Bearer token for the JWT virtual proxy. Reuses the same OAuth /
   * JWT scope as `QLIK_BASELINE_TOKEN` so admins don't manage two
   * tokens. Optional — when unset, the WebSocket handshake uses
   * cookie auth (browser-style; only works behind a session-based
   * virtual proxy, which typical hospital deployments do not use, so
   * production installs MUST set this).
   */
  token: string | null;
  /** Hard cap on total wall-clock per evaluate. Default 15s. */
  timeoutMs: number;
}

export type EngineEvaluatorReason =
  | "not_configured"
  | "auth"
  | "transport"
  | "parse"
  | "http"
  | "timeout"
  | "unsupported";

export type EngineEvaluatorResult =
  | { ok: true; value: number | null }
  | { ok: false; reason: EngineEvaluatorReason; status?: number; message: string };

const DEFAULT_TIMEOUT_MS = 15000;

export function resolveQlikEngineConfig(): QlikEngineConfig | null {
  // Reuse Qlik baseline base URL: rewrite https→wss / http→ws so
  // operators don't have to maintain two URLs that point at the same
  // Qlik tenant.
  const baseUrl = process.env.QLIK_BASELINE_BASE_URL ?? process.env.QLIK_ENGINE_WS_URL;
  if (!baseUrl) return null;
  const wsUrl = baseUrl
    .replace(/\/+$/, "")
    .replace(/^https:/i, "wss:")
    .replace(/^http:/i, "ws:");
  if (!/^wss?:\/\//i.test(wsUrl)) return null;
  const token = process.env.QLIK_BASELINE_TOKEN ?? process.env.QLIK_ENGINE_TOKEN ?? null;
  const rawTimeout = process.env.QLIK_ENGINE_TIMEOUT_MS;
  const parsed = rawTimeout ? Number(rawTimeout) : DEFAULT_TIMEOUT_MS;
  return {
    wsUrl,
    token,
    timeoutMs: Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS,
  };
}

/**
 * Encode a single dimension cell as a Qlik Set Analysis literal.
 * - null → empty set `{}` (matches missing values only)
 * - number → bare numeric token (Qlik accepts both `{1}` and `{"1"}`)
 * - string → single-quoted, with embedded quotes doubled.
 */
export function encodeSetAnalysisValue(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  // Single-quote escape per Qlik Set Analysis grammar.
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Wrap a measure expression so it filters by the supplied dim tuple.
 * Produces a Set Analysis prefix that constrains the eval to the
 * single matching row. Strips any leading `=` from the user's
 * expression (Qlik measures are stored with the leading `=` but the
 * Engine API expects bare expressions).
 */
export function buildFilteredMeasureExpression(
  measureExpression: string,
  dims: ReadonlyArray<{ field: string; value: string | number | null }>,
): string {
  const expr = measureExpression.trim().replace(/^=+/, "").trim();
  if (dims.length === 0) return `=${expr}`;
  const filters = dims
    .map((d) => {
      const v = encodeSetAnalysisValue(d.value);
      return `[${d.field.replace(/]/g, "]]")}]={${v}}`;
    })
    .join(", ");
  // Aggregate the user's expression under the set-modified context.
  // We use Sum({<...>} Aggr(measure, dims)) when the expression
  // already aggregates — `Aggr` is safe even if the inner already
  // aggregates because Qlik is forgiving in that direction. Most
  // Production measures are typically wrapped (Sum/Count/Avg/...), so
  // the simpler `<set>expression` form is preferred.
  if (/^(Sum|Count|Avg|Min|Max|Only)\s*\(/i.test(expr)) {
    // Inject the set into the outermost aggregation: `Sum( ... )` →
    // `Sum({<set>} ... )`. Defensive regex captures the function +
    // first paren and inserts the set right after.
    return `=${expr.replace(/^(\w+)\s*\(/, `$1({<${filters}>} `)}`;
  }
  // Fall back to wrapping in Sum({<set>} ...) — the comparator only
  // cares about the per-tuple numeric value; if the inner expression
  // is non-aggregating, summing the single matched row reproduces it.
  return `=Sum({<${filters}>} ${expr})`;
}

interface JsonRpcEnvelope {
  jsonrpc: string;
  id?: number;
  method?: string;
  handle?: number;
  params?: unknown;
  result?: { qReturn?: { qHandle?: number; qType?: string }; qDataPages?: Array<{ qMatrix?: Array<Array<{ qNum?: number | string; qText?: string; qState?: string }>> }> };
  error?: { code?: number; message?: string };
  change?: number[];
  close?: number[];
}

export type EngineFieldValuesResult =
  | { ok: true; values: Array<string | number | null> }
  | { ok: false; reason: EngineEvaluatorReason; status?: number; message: string };

/**
 * Minimal hand-rolled Qlik Engine JSON-RPC client. One instance per
 * `evaluateMeasure` call; no connection pooling because measure
 * evaluation is bursty (a comparator run is a few hundred to a few
 * thousand calls in a tight window) and Qlik's WebSocket sessions
 * carry per-app state we'd rather isolate per call.
 */
export class QlikEngineClient {
  constructor(private readonly cfg: QlikEngineConfig) {}

  /**
   * Evaluate `measureExpression` filtered by `dimensions` against
   * `qlikAppId`. Returns the numeric value or a typed failure.
   */
  async evaluateMeasure(args: {
    qlikAppId: string;
    measureExpression: string;
    dimensions: ReadonlyArray<{ field: string; value: string | number | null }>;
    /** Override the env timeout for one call (e.g. tests). */
    timeoutMsOverride?: number;
  }): Promise<EngineEvaluatorResult> {
    const timeoutMs = args.timeoutMsOverride ?? this.cfg.timeoutMs;
    const url = `${this.cfg.wsUrl}/app/${encodeURIComponent(args.qlikAppId)}`;
    const headers: Record<string, string> = {};
    if (this.cfg.token) {
      headers["Authorization"] = `Bearer ${this.cfg.token}`;
    }
    let ws: WsInstance | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    try {
      const result = await new Promise<EngineEvaluatorResult>((resolve) => {
        ws = new WsClient(url, { headers });
        const pending = new Map<number, (env: JsonRpcEnvelope) => void>();
        let nextId = 1;
        let docHandle: number | null = null;
        let cubeHandle: number | null = null;
        let cubeId: string | null = null;

        const finish = (r: EngineEvaluatorResult) => {
          if (timer) clearTimeout(timer);
          timer = null;
          try {
            ws?.close();
          } catch {
            /* noop */
          }
          resolve(r);
        };

        timer = setTimeout(() => {
          timedOut = true;
          finish({
            ok: false,
            reason: "timeout",
            message: `Qlik Engine evaluate timed out after ${timeoutMs}ms`,
          });
        }, timeoutMs);
        if (typeof timer.unref === "function") timer.unref();

        const send = (
          method: string,
          handle: number,
          params: unknown,
        ): Promise<JsonRpcEnvelope> => {
          const id = nextId++;
          return new Promise<JsonRpcEnvelope>((resolveCall, rejectCall) => {
            pending.set(id, (env) => {
              if (env.error) {
                rejectCall(
                  new Error(`Engine error ${env.error.code ?? "?"}: ${env.error.message ?? ""}`),
                );
                return;
              }
              resolveCall(env);
            });
            try {
              ws!.send(JSON.stringify({ jsonrpc: "2.0", id, method, handle, params }));
            } catch (e) {
              pending.delete(id);
              rejectCall(e as Error);
            }
          });
        };

        ws.on("open", () => {
          (async () => {
            try {
              // 1. OpenDoc — handle:-1 is the Global handle.
              const open = await send("OpenDoc", -1, [args.qlikAppId]);
              docHandle = open.result?.qReturn?.qHandle ?? null;
              if (docHandle == null) {
                finish({ ok: false, reason: "parse", message: "OpenDoc returned no handle" });
                return;
              }
              // 2. CreateSessionObject — minimal hypercube containing
              //    just the filtered measure (no dimensions needed
              //    because the Set Analysis filter narrows to the
              //    single matching row at evaluation time).
              cubeId = `qs-eval-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
              const filtered = buildFilteredMeasureExpression(
                args.measureExpression,
                args.dimensions,
              );
              const create = await send("CreateSessionObject", docHandle, [
                {
                  qInfo: { qId: cubeId, qType: "vizshift-eval" },
                  qHyperCubeDef: {
                    qDimensions: [],
                    qMeasures: [{ qDef: { qDef: filtered } }],
                    qInitialDataFetch: [{ qTop: 0, qLeft: 0, qHeight: 1, qWidth: 1 }],
                  },
                },
              ]);
              cubeHandle = create.result?.qReturn?.qHandle ?? null;
              if (cubeHandle == null) {
                finish({ ok: false, reason: "parse", message: "CreateSessionObject returned no handle" });
                return;
              }
              // 3. GetHyperCubeData — pull the single computed cell.
              const data = await send("GetHyperCubeData", cubeHandle, [
                "/qHyperCubeDef",
                [{ qTop: 0, qLeft: 0, qHeight: 1, qWidth: 1 }],
              ]);
              const matrix = data.result?.qDataPages?.[0]?.qMatrix;
              if (!matrix || matrix.length === 0 || matrix[0].length === 0) {
                finish({ ok: true, value: null });
              } else {
                const cell = matrix[0][0];
                const num = typeof cell?.qNum === "number" ? cell.qNum : Number(cell?.qNum);
                if (!Number.isFinite(num)) {
                  finish({ ok: true, value: null });
                } else {
                  finish({ ok: true, value: num });
                }
              }
              // Best-effort cleanup; ignore errors.
              try {
                await send("DestroySessionObject", docHandle, [cubeId]);
              } catch {
                /* noop */
              }
            } catch (callErr) {
              if (timedOut) return;
              const msg = (callErr as Error).message;
              finish({
                ok: false,
                reason: msg.startsWith("Engine error") ? "http" : "transport",
                message: msg,
              });
            }
          })().catch((e) => {
            if (!timedOut) {
              finish({ ok: false, reason: "transport", message: (e as Error).message });
            }
          });
        });

        ws.on("message", (raw: Buffer | ArrayBuffer | string) => {
          let env: JsonRpcEnvelope;
          try {
            env = JSON.parse(raw.toString()) as JsonRpcEnvelope;
          } catch {
            return; // ignore non-JSON frames
          }
          if (env.id != null) {
            const cb = pending.get(env.id);
            if (cb) {
              pending.delete(env.id);
              cb(env);
            }
          }
        });

        ws.on("unexpected-response", (_req: unknown, res: { statusCode?: number }) => {
          const status = res.statusCode ?? 0;
          finish({
            ok: false,
            reason: status === 401 || status === 403 ? "auth" : "http",
            status,
            message: `Engine WebSocket handshake rejected (HTTP ${status})`,
          });
        });

        ws.on("error", (err: Error) => {
          if (timedOut) return;
          finish({
            ok: false,
            reason: "transport",
            message: (err as Error).message,
          });
        });

        ws.on("close", () => {
          // Resolve unresolved pending calls as transport errors.
          for (const cb of Array.from(pending.values())) {
            cb({ jsonrpc: "2.0", error: { message: "WebSocket closed before response" } });
          }
          pending.clear();
        });
      });
      return result;
    } finally {
      if (timer) clearTimeout(timer);
      try {
        // TS narrows `ws` to `never` here because the assignment lives
        // inside a synchronously-invoked Promise callback that the
        // control-flow analyser can't see through. The runtime value
        // is unambiguously `WsInstance | null`.
        const open = ws as WsInstance | null;
        open?.close();
      } catch {
        /* noop */
      }
    }
  }

  /**
   * Task #217 — enumerate the top-`limit` distinct values of `field`
   * against `qlikAppId`, ordered by frequency (Qlik's default hypercube
   * sort). Used to source REAL dimension values for per-tuple fidelity
   * sampling — the comparator never fabricates dim values, so an empty /
   * failed result honestly degrades that field to no per-tuple slices.
   *
   * Builds a one-dimension, zero-measure hypercube and reads the first
   * column. Excludes Qlik "excluded"/null cells so we sample only
   * present values. NEVER throws.
   */
  async listFieldValues(args: {
    qlikAppId: string;
    field: string;
    limit: number;
    timeoutMsOverride?: number;
  }): Promise<EngineFieldValuesResult> {
    const timeoutMs = args.timeoutMsOverride ?? this.cfg.timeoutMs;
    const height = Math.max(1, Math.min(args.limit, 10000));
    const url = `${this.cfg.wsUrl}/app/${encodeURIComponent(args.qlikAppId)}`;
    const headers: Record<string, string> = {};
    if (this.cfg.token) headers["Authorization"] = `Bearer ${this.cfg.token}`;
    let ws: WsInstance | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    try {
      const result = await new Promise<EngineFieldValuesResult>((resolve) => {
        ws = new WsClient(url, { headers });
        const pending = new Map<number, (env: JsonRpcEnvelope) => void>();
        let nextId = 1;
        let docHandle: number | null = null;
        let cubeId: string | null = null;

        const finish = (r: EngineFieldValuesResult) => {
          if (timer) clearTimeout(timer);
          timer = null;
          try {
            ws?.close();
          } catch {
            /* noop */
          }
          resolve(r);
        };

        timer = setTimeout(() => {
          timedOut = true;
          finish({
            ok: false,
            reason: "timeout",
            message: `Qlik Engine field-values timed out after ${timeoutMs}ms`,
          });
        }, timeoutMs);
        if (typeof timer.unref === "function") timer.unref();

        const send = (
          method: string,
          handle: number,
          params: unknown,
        ): Promise<JsonRpcEnvelope> => {
          const id = nextId++;
          return new Promise<JsonRpcEnvelope>((resolveCall, rejectCall) => {
            pending.set(id, (env) => {
              if (env.error) {
                rejectCall(
                  new Error(`Engine error ${env.error.code ?? "?"}: ${env.error.message ?? ""}`),
                );
                return;
              }
              resolveCall(env);
            });
            try {
              ws!.send(JSON.stringify({ jsonrpc: "2.0", id, method, handle, params }));
            } catch (e) {
              pending.delete(id);
              rejectCall(e as Error);
            }
          });
        };

        ws.on("open", () => {
          (async () => {
            try {
              const open = await send("OpenDoc", -1, [args.qlikAppId]);
              docHandle = open.result?.qReturn?.qHandle ?? null;
              if (docHandle == null) {
                finish({ ok: false, reason: "parse", message: "OpenDoc returned no handle" });
                return;
              }
              cubeId = `qs-fv-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
              const create = await send("CreateSessionObject", docHandle, [
                {
                  qInfo: { qId: cubeId, qType: "vizshift-fieldvalues" },
                  qHyperCubeDef: {
                    qDimensions: [
                      { qDef: { qFieldDefs: [args.field] } },
                    ],
                    qMeasures: [],
                    qInitialDataFetch: [
                      { qTop: 0, qLeft: 0, qHeight: height, qWidth: 1 },
                    ],
                  },
                },
              ]);
              const cubeHandle = create.result?.qReturn?.qHandle ?? null;
              if (cubeHandle == null) {
                finish({ ok: false, reason: "parse", message: "CreateSessionObject returned no handle" });
                return;
              }
              const data = await send("GetHyperCubeData", cubeHandle, [
                "/qHyperCubeDef",
                [{ qTop: 0, qLeft: 0, qHeight: height, qWidth: 1 }],
              ]);
              const matrix = data.result?.qDataPages?.[0]?.qMatrix ?? [];
              const values: Array<string | number | null> = [];
              for (const row of matrix) {
                const cell = row?.[0];
                if (!cell) continue;
                // Skip Qlik "excluded"/"locked-excluded" states — we only
                // want values present in the current selection state.
                if (cell.qState === "X" || cell.qState === "XS") continue;
                const num =
                  typeof cell.qNum === "number" ? cell.qNum : Number(cell.qNum);
                if (Number.isFinite(num) && cell.qText !== undefined && cell.qText !== "") {
                  // Numeric dimension: prefer the number.
                  values.push(num);
                } else if (cell.qText !== undefined && cell.qText !== "") {
                  values.push(cell.qText);
                }
              }
              finish({ ok: true, values });
              try {
                await send("DestroySessionObject", docHandle, [cubeId]);
              } catch {
                /* noop */
              }
            } catch (callErr) {
              if (timedOut) return;
              const msg = (callErr as Error).message;
              finish({
                ok: false,
                reason: msg.startsWith("Engine error") ? "http" : "transport",
                message: msg,
              });
            }
          })().catch((e) => {
            if (!timedOut) {
              finish({ ok: false, reason: "transport", message: (e as Error).message });
            }
          });
        });

        ws.on("message", (raw: Buffer | ArrayBuffer | string) => {
          let env: JsonRpcEnvelope;
          try {
            env = JSON.parse(raw.toString()) as JsonRpcEnvelope;
          } catch {
            return;
          }
          if (env.id != null) {
            const cb = pending.get(env.id);
            if (cb) {
              pending.delete(env.id);
              cb(env);
            }
          }
        });

        ws.on("unexpected-response", (_req: unknown, res: { statusCode?: number }) => {
          const status = res.statusCode ?? 0;
          finish({
            ok: false,
            reason: status === 401 || status === 403 ? "auth" : "http",
            status,
            message: `Engine WebSocket handshake rejected (HTTP ${status})`,
          });
        });

        ws.on("error", (err: Error) => {
          if (timedOut) return;
          finish({ ok: false, reason: "transport", message: (err as Error).message });
        });

        ws.on("close", () => {
          for (const cb of Array.from(pending.values())) {
            cb({ jsonrpc: "2.0", error: { message: "WebSocket closed before response" } });
          }
          pending.clear();
        });
      });
      return result;
    } finally {
      if (timer) clearTimeout(timer);
      try {
        const open = ws as WsInstance | null;
        open?.close();
      } catch {
        /* noop */
      }
    }
  }
}
