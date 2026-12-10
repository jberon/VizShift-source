import type { Request, Response, NextFunction, RequestHandler } from "express";
import { log } from "../log";

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void | Response>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * F-04: error-log dedupe/sampling.
 *
 * During a sustained outage (e.g. DB down), every polling client re-hits the
 * same endpoints every few seconds and each request lands here, emitting an
 * identical `error`-level line. At fleet scale that buries genuine signal and
 * inflates log-shipping cost. This sampler collapses repeated identical errors:
 * the first occurrence of a signature is logged immediately, subsequent
 * identical errors are counted and suppressed, and at most one summary line per
 * SAMPLE_INTERVAL_MS reports how many were suppressed. When the error stops the
 * counter naturally goes quiet; when a *different* error appears it logs fresh.
 */
const SAMPLE_INTERVAL_MS = 10_000;
const SAMPLER_MAX_KEYS = 500;

type SigState = { suppressed: number; lastEmit: number };
const errorSampler = new Map<string, SigState>();

function sampleError(signature: string): { emit: boolean; suppressed: number } {
  const now = Date.now();
  const prev = errorSampler.get(signature);
  if (!prev) {
    // Bound memory: if the keyspace explodes (many distinct errors), reset.
    if (errorSampler.size >= SAMPLER_MAX_KEYS) errorSampler.clear();
    errorSampler.set(signature, { suppressed: 0, lastEmit: now });
    return { emit: true, suppressed: 0 };
  }
  if (now - prev.lastEmit >= SAMPLE_INTERVAL_MS) {
    const suppressed = prev.suppressed;
    prev.lastEmit = now;
    prev.suppressed = 0;
    return { emit: true, suppressed };
  }
  prev.suppressed++;
  return { emit: false, suppressed: 0 };
}

// Connection-level DB failures that should surface as an honest 503 rather
// than a generic 500. Matches tedious ConnectionError ("Failed to connect to
// host:port - ..."), socket-level failures (ECONNREFUSED/ESOCKET/connection
// lost), and tarn's pool-acquire TimeoutError raised when acquireTimeoutMillis
// elapses because no connection could be established.
const DB_UNREACHABLE_PATTERNS = [
  /failed to connect to/i,
  /could not connect/i,
  /econnrefused/i,
  /esocket/i,
  /connection lost/i,
  /connection is closed/i,
  /acquireconnection.*timeout/i,
];

// SQLite (embedded) analogues: the file being unopenable/unwritable or the
// single writer staying contended past busy_timeout are the "database
// unavailable" cases — surface an honest 503, same as an unreachable
// SQL Server. better-sqlite3 sets `code` to the primary or extended
// result-code name (e.g. SQLITE_CANTOPEN, SQLITE_IOERR_WRITE).
const SQLITE_UNREACHABLE_CODE_PREFIXES = [
  "SQLITE_CANTOPEN",
  "SQLITE_READONLY",
  "SQLITE_IOERR",
  "SQLITE_CORRUPT",
  "SQLITE_NOTADB",
  "SQLITE_BUSY",
  "SQLITE_FULL",
  "SQLITE_PERM",
];

export function isDbUnreachableError(err: Error): boolean {
  if (err.name === "ConnectionError") return true;
  if (err.name === "TimeoutError" && /acquire/i.test(err.message)) return true;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string") {
    if (
      SQLITE_UNREACHABLE_CODE_PREFIXES.some(
        (p) => code === p || code.startsWith(`${p}_`),
      )
    ) {
      return true;
    }
  }
  return DB_UNREACHABLE_PATTERNS.some((p) => p.test(err.message));
}

export function errorHandler(err: Error, req: Request, res: Response, next: NextFunction) {
  const signature = `${req.method} ${req.path} :: ${err.message}`;
  const { emit, suppressed } = sampleError(signature);
  if (emit) {
    const suffix =
      suppressed > 0
        ? ` (+${suppressed} identical suppressed in last ${SAMPLE_INTERVAL_MS / 1000}s)`
        : "";
    log(`[${req.method}] ${req.path} - Error: ${err.message}${suffix}`, "error");
    // tedious buries the true SQL failure (constraint violation, deadlock,
    // conversion error…) in `precedingErrors` and surfaces only the final
    // symptom (e.g. "ROLLBACK TRANSACTION has no corresponding BEGIN") —
    // log them so the root cause is never masked in the server log.
    const preceding = (err as { precedingErrors?: Error[] }).precedingErrors;
    if (Array.isArray(preceding)) {
      for (const pe of preceding) {
        log(`[${req.method}] ${req.path} - preceding SQL error: ${pe.message}`, "error");
      }
    }
  }

  // If the response was already sent (e.g. the request-timeout middleware
  // aborted and replied, or a streaming handler already flushed headers) and
  // the underlying handler *then* rejects, attempting to send again throws
  // ERR_HTTP_HEADERS_SENT and crashes this handler. The error is already
  // logged above; delegate to Express's built-in handler, which correctly
  // tears down the socket for a flushed-but-unended response instead of
  // leaving the client to hang.
  if (res.headersSent) {
    return next(err);
  }

  if (err.message.includes("Only QVD") || err.message.includes("Only Qlik")) {
    return res.status(400).json({ error: err.message });
  }

  // Honest 503 when SQL Server is unreachable: connection-level failures
  // (tedious ConnectionError, tarn pool-acquire timeout, socket resets) mean
  // the service is temporarily unavailable, not an application bug. A fixed
  // message is returned in every environment so the raw error (which can
  // contain the DB host/port) never reaches the client; full detail is in the
  // server log above.
  // Note: tarn's acquire TimeoutError also fires when the pool is healthy but
  // saturated (all connections busy past the acquire window), so the message
  // says "temporarily unavailable" rather than asserting the DB is down.
  if (isDbUnreachableError(err)) {
    return res.status(503).json({
      error: "Service temporarily unavailable — the database could not be reached. Please retry shortly.",
      code: "DB_UNAVAILABLE",
    });
  }

  const statusCode = res.statusCode && res.statusCode >= 400 ? res.statusCode : 500;
  res.status(statusCode).json({
    error: process.env.NODE_ENV === "production" ? "Internal server error" : err.message,
  });
}
