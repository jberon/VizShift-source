/**
 * Task #294 — bounded head reads for QVD analysis.
 *
 * A QVD file is an XML header (`<QvdTableHeader>…</QvdTableHeader>`)
 * followed by a binary symbol/bit-index payload that the analyzer never
 * needs. Buffering a 500 MB QVD just to read a sub-MB header is the single
 * biggest avoidable memory cost in the worker, so this helper consumes a
 * Readable only until the terminator appears (or a hard byte bound is hit)
 * and then stops pulling.
 *
 * Contract:
 * - Returns the accumulated head (through the end of the terminator when
 *   found) plus how many bytes were consumed from the source and why the
 *   read stopped.
 * - Terminator matching is overlap-safe: a terminator straddling a chunk
 *   boundary is still found (a `terminatorLength - 1` tail of the previous
 *   chunk is re-scanned with each new chunk).
 * - Early exit destroys the source: we iterate with the stream's async
 *   iterator, whose `return()` (triggered by `break`) destroys the
 *   underlying stream — no fd/socket leak for fs read-streams or S3 bodies.
 *   NOTE (encryption): callers must NOT point this at an
 *   envelope-encrypted blob's `readObjectStream` — that stream is a
 *   pipe(decryptor) whose destroy does not propagate to the source, and the
 *   AES-GCM decryptor materializes the full plaintext before emitting
 *   anything, so nothing is saved. The processor branches encrypted blobs
 *   to a full `readObject()` instead (see `loadSourceBuffer`).
 * - This helper never fabricates or truncates silently: when the bound is
 *   hit without a terminator it reports `stoppedBy: "bound"` and the caller
 *   fails the job honestly (`QvdParseError("header_too_large")`).
 */

import type { Readable } from "node:stream";

export interface BoundedHeadResult {
  /**
   * Bytes read from the stream. When the terminator was found this is
   * trimmed to end exactly at the terminator's last byte; otherwise it is
   * everything consumed before EOF / the bound.
   */
  head: Buffer;
  /** Total bytes pulled off the source stream (test/observability hook). */
  bytesConsumed: number;
  /** Why the read stopped. */
  stoppedBy: "terminator" | "eof" | "bound";
}

export async function readBoundedHead(
  stream: Readable,
  opts: { maxBytes: number; terminator: string | Buffer },
): Promise<BoundedHeadResult> {
  const terminator = Buffer.isBuffer(opts.terminator)
    ? opts.terminator
    : Buffer.from(opts.terminator, "utf-8");
  if (terminator.length === 0) throw new Error("readBoundedHead: empty terminator");
  const maxBytes = Math.max(1, Math.floor(opts.maxBytes));

  const chunks: Buffer[] = [];
  let total = 0;
  /** Tail of the previous chunk (terminator.length - 1 bytes) for overlap-safe search. */
  let tail = Buffer.alloc(0);
  let stoppedBy: BoundedHeadResult["stoppedBy"] = "eof";
  /** Absolute offset (into the accumulated head) of the terminator's end, when found. */
  let terminatorEnd = -1;

  for await (const raw of stream) {
    const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (chunk.length === 0) continue;
    chunks.push(chunk);
    total += chunk.length;

    const window = tail.length > 0 ? Buffer.concat([tail, chunk]) : chunk;
    const idx = window.indexOf(terminator);
    if (idx !== -1) {
      // Absolute position: bytes accumulated before this chunk minus the
      // re-scanned tail, plus the index within the window.
      terminatorEnd = total - chunk.length - tail.length + idx + terminator.length;
      stoppedBy = "terminator";
      break; // async-iterator return() destroys the source stream
    }
    if (total >= maxBytes) {
      stoppedBy = "bound";
      break; // async-iterator return() destroys the source stream
    }
    tail = window.length > terminator.length - 1
      ? window.subarray(window.length - (terminator.length - 1))
      : window;
  }

  let head = Buffer.concat(chunks);
  if (stoppedBy === "terminator" && terminatorEnd >= 0 && terminatorEnd < head.length) {
    head = head.subarray(0, terminatorEnd);
  }
  return { head, bytesConsumed: total, stoppedBy };
}
