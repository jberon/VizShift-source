/**
 * Task #294 — bounded-memory regression tests for readBoundedHead.
 *
 * The synthetic "large QVD" is a generator-backed Readable that yields
 * chunks on demand, so the test itself never allocates the full file. The
 * memory bound is proven by byte accounting: the generator counts how many
 * bytes the reader actually pulled, which must stay near the header size —
 * not the (nominal) hundreds of MB behind it. RSS assertions are
 * deliberately avoided (GC/allocator-dependent, flaky in CI).
 */
import { describe, it, expect } from "vitest";
import { Readable } from "node:stream";
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBoundedHead } from "./boundedRead";

const TERMINATOR = "</QvdTableHeader>";
const CHUNK_SIZE = 64 * 1024;

/**
 * Build a Readable that serves `head` followed by `payloadBytes` of filler,
 * yielding CHUNK_SIZE chunks lazily. Returns a byte counter for how much
 * the consumer actually pulled off the generator.
 */
function syntheticQvd(head: Buffer, payloadBytes: number, chunkSize = CHUNK_SIZE) {
  const counter = { produced: 0 };
  function* gen() {
    let offset = 0;
    while (offset < head.length) {
      const chunk = head.subarray(offset, Math.min(offset + chunkSize, head.length));
      offset += chunk.length;
      counter.produced += chunk.length;
      yield chunk;
    }
    let remaining = payloadBytes;
    const filler = Buffer.alloc(chunkSize, 0xab);
    while (remaining > 0) {
      const chunk = remaining >= chunkSize ? filler : Buffer.alloc(remaining, 0xab);
      remaining -= chunk.length;
      counter.produced += chunk.length;
      yield chunk;
    }
  }
  return { stream: Readable.from(gen()), counter };
}

function qvdHeader(extraXmlBytes = 0): Buffer {
  const padding = extraXmlBytes > 0 ? `<Comment>${"x".repeat(extraXmlBytes)}</Comment>` : "";
  return Buffer.from(
    `<QvdTableHeader><TableName>Patients</TableName>${padding}${TERMINATOR}`,
    "utf-8",
  );
}

describe("readBoundedHead", () => {
  it("reads only the header region of a nominally-200MB QVD (bounded-memory regression)", async () => {
    const head = qvdHeader(100_000); // ~100 KB header
    const twoHundredMb = 200 * 1024 * 1024;
    const { stream, counter } = syntheticQvd(head, twoHundredMb);

    const result = await readBoundedHead(stream, {
      maxBytes: 16 * 1024 * 1024,
      terminator: TERMINATOR,
    });

    expect(result.stoppedBy).toBe("terminator");
    expect(result.head.toString("utf-8")).toBe(head.toString("utf-8"));
    // The reader must stop pulling as soon as the terminator lands: consumed
    // bytes stay within one chunk of the header, nowhere near 200 MB.
    expect(result.bytesConsumed).toBeLessThanOrEqual(head.length + CHUNK_SIZE);
    // And the generator itself produced only marginally more (stream
    // readahead is bounded by the highWaterMark, not the file size).
    expect(counter.produced).toBeLessThan(4 * 1024 * 1024);
  });

  it("destroys the source stream on early exit (no fd leak)", async () => {
    const { stream } = syntheticQvd(qvdHeader(), 50 * 1024 * 1024);
    await readBoundedHead(stream, { maxBytes: 16 * 1024 * 1024, terminator: TERMINATOR });
    expect(stream.destroyed).toBe(true);
  });

  it("finds a terminator that straddles a chunk boundary", async () => {
    // Split the terminator across two chunks: "...</QvdTable" | "Header>...".
    const before = Buffer.from("<QvdTableHeader><TableName>T</TableName></QvdTable");
    const after = Buffer.from("Header>BINARYPAYLOAD");
    const stream = Readable.from((function* () {
      yield before;
      yield after;
    })());

    const result = await readBoundedHead(stream, { maxBytes: 1024, terminator: TERMINATOR });
    expect(result.stoppedBy).toBe("terminator");
    expect(result.head.toString("utf-8")).toBe(
      "<QvdTableHeader><TableName>T</TableName></QvdTableHeader>",
    );
  });

  it("trims the head to end exactly at the terminator", async () => {
    const stream = Readable.from((function* () {
      yield Buffer.from(`<QvdTableHeader>x${TERMINATOR}BINARY-JUNK-AFTER`);
    })());
    const result = await readBoundedHead(stream, { maxBytes: 1024, terminator: TERMINATOR });
    expect(result.head.toString("utf-8").endsWith(TERMINATOR)).toBe(true);
    expect(result.head.toString("utf-8")).not.toContain("BINARY-JUNK");
  });

  it("reports stoppedBy 'bound' when no terminator appears within maxBytes", async () => {
    const maxBytes = 1 * 1024 * 1024;
    const { stream, counter } = syntheticQvd(Buffer.alloc(0), 50 * 1024 * 1024);
    const result = await readBoundedHead(stream, { maxBytes, terminator: TERMINATOR });
    expect(result.stoppedBy).toBe("bound");
    // Consumed at least the bound (it had to look) but stopped within a
    // chunk of it — not the full 50 MB.
    expect(result.bytesConsumed).toBeGreaterThanOrEqual(maxBytes);
    expect(result.bytesConsumed).toBeLessThanOrEqual(maxBytes + CHUNK_SIZE);
    expect(counter.produced).toBeLessThan(4 * 1024 * 1024);
    expect(stream.destroyed).toBe(true);
  });

  it("passes through a small terminator-less file as EOF (honest no_header path downstream)", async () => {
    const junk = Buffer.from("not a qlik artifact at all");
    const stream = Readable.from((function* () {
      yield junk;
    })());
    const result = await readBoundedHead(stream, { maxBytes: 16 * 1024 * 1024, terminator: TERMINATOR });
    expect(result.stoppedBy).toBe("eof");
    expect(result.head.equals(junk)).toBe(true);
    expect(result.bytesConsumed).toBe(junk.length);
  });

  it("handles an empty stream (zero-byte blob)", async () => {
    const stream = Readable.from((function* () {})());
    const result = await readBoundedHead(stream, { maxBytes: 1024, terminator: TERMINATOR });
    expect(result.stoppedBy).toBe("eof");
    expect(result.head.length).toBe(0);
    expect(result.bytesConsumed).toBe(0);
  });

  it("propagates stream errors", async () => {
    const stream = new Readable({
      read() {
        this.destroy(new Error("disk exploded"));
      },
    });
    await expect(
      readBoundedHead(stream, { maxBytes: 1024, terminator: TERMINATOR }),
    ).rejects.toThrow("disk exploded");
  });

  // Task #554 (draft #303) — the synthetic-stream tests above prove byte
  // accounting; this one proves the same bound against a REAL file on
  // disk through fs.createReadStream (the shape the local storage driver
  // hands the worker): a 4 MB file must cost ~one 64 KB chunk, not 4 MB.
  it("reads a real on-disk file boundedly (header found, tail never pulled)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bounded-read-"));
    const file = join(dir, "large.qvd");
    try {
      const header = Buffer.concat([
        Buffer.from(`<QvdTableHeader><TableName>Real</TableName>${TERMINATOR}`, "utf-8"),
      ]);
      const fourMb = 4 * 1024 * 1024;
      writeFileSync(file, Buffer.concat([header, Buffer.alloc(fourMb, 0xab)]));

      const stream = createReadStream(file);
      const result = await readBoundedHead(stream, {
        maxBytes: 1024 * 1024,
        terminator: TERMINATOR,
      });
      expect(result.stoppedBy).toBe("terminator");
      expect(result.head.toString("utf-8")).toContain("<TableName>Real</TableName>");
      expect(result.head.subarray(-TERMINATOR.length).toString("utf-8")).toBe(TERMINATOR);
      // One 64 KB default chunk should satisfy the read; allow a little
      // slack but stay orders of magnitude under the file size.
      expect(result.bytesConsumed).toBeLessThan(256 * 1024);
      expect(stream.bytesRead).toBeLessThan(512 * 1024);
      expect(stream.destroyed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
