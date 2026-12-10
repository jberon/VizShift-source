import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fsp } from "fs";
import path from "path";
import os from "os";
import { Readable } from "stream";
import { LocalFilesystemAdapter } from "./local";
import { ObjectNotFoundError } from "./types";

describe("LocalFilesystemAdapter", () => {
  let dir: string;
  let adapter: LocalFilesystemAdapter;

  beforeEach(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vizshift-storage-"));
    adapter = new LocalFilesystemAdapter({
      storageDir: dir,
      signingSecret: "test-secret",
      publicBaseUrl: "http://localhost:5000",
    });
  });

  afterEach(async () => {
    await fsp.rm(dir, { recursive: true, force: true });
  });

  it("issues a signed upload URL with /objects/ object path", async () => {
    const result = await adapter.getUploadURL();
    expect(result.uploadURL).toMatch(/^http:\/\/localhost:5000\/api\/local-uploads\/[A-Za-z0-9_-]+$/);
    expect(result.objectPath).toMatch(/^\/objects\/uploads\/[a-f0-9-]{36}$/);
  });

  it("verifyToken accepts the issued token and yields the same objectId", async () => {
    const { uploadURL, objectPath } = await adapter.getUploadURL();
    const token = uploadURL.split("/").pop()!;
    const expectedId = objectPath.split("/").pop()!;
    expect(adapter.verifyToken(token).objectId).toBe(expectedId);
  });

  it("verifyToken rejects a tampered token", async () => {
    const { uploadURL } = await adapter.getUploadURL();
    const token = uploadURL.split("/").pop()!;
    const tampered = token.slice(0, -2) + "xx";
    expect(() => adapter.verifyToken(tampered)).toThrow();
  });

  it("verifyToken rejects an expired token", () => {
    const cheat = new (LocalFilesystemAdapter as any)({
      storageDir: dir,
      signingSecret: "test-secret",
    }) as LocalFilesystemAdapter;
    const expired = (cheat as any).signToken({
      objectId: "00000000-0000-0000-0000-000000000000",
      exp: Math.floor(Date.now() / 1000) - 10,
    }) as string;
    expect(() => cheat.verifyToken(expired)).toThrow(/expired/i);
  });

  it("writeUpload then serveObject round-trips file content with content-type", async () => {
    const { objectPath } = await adapter.getUploadURL();
    const objectId = objectPath.split("/").pop()!;
    await adapter.writeUpload(objectId, Readable.from(Buffer.from("hello world")), "text/plain");

    const headers: Record<string, string> = {};
    let body = "";
    const fakeRes: any = {
      set: (h: any) => Object.assign(headers, h),
      on: () => fakeRes,
      once: () => fakeRes,
      emit: () => true,
      write: (chunk: any) => { body += chunk.toString(); return true; },
      end: () => fakeRes,
    };
    await adapter.serveObject(objectPath, fakeRes);
    expect(headers["Content-Type"]).toBe("application/octet-stream");
    expect(headers["Content-Disposition"]).toMatch(/^attachment; filename=/);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Content-Length"]).toBe(String(Buffer.byteLength("hello world")));
    expect(body).toBe("hello world");
  });

  it("never serves caller-provided content-type (XSS hardening)", async () => {
    const { objectPath } = await adapter.getUploadURL();
    const objectId = objectPath.split("/").pop()!;
    await adapter.writeUpload(
      objectId,
      Readable.from(Buffer.from("<script>alert(1)</script>")),
      "text/html",
    );
    const headers: Record<string, string> = {};
    const fakeRes: any = {
      set: (h: any) => Object.assign(headers, h),
      on: () => fakeRes, once: () => fakeRes, emit: () => true,
      write: () => true, end: () => fakeRes,
    };
    await adapter.serveObject(objectPath, fakeRes);
    expect(headers["Content-Type"]).toBe("application/octet-stream");
  });

  it("serveObject throws ObjectNotFoundError for missing objects", async () => {
    await expect(
      adapter.serveObject("/objects/uploads/00000000-0000-0000-0000-000000000000", {} as any),
    ).rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("serveObject rejects malformed paths", async () => {
    await expect(adapter.serveObject("/objects/something-else", {} as any))
      .rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("normalizeObjectPath maps an upload-token URL back to /objects/...", async () => {
    const { uploadURL, objectPath } = await adapter.getUploadURL();
    expect(adapter.normalizeObjectPath(uploadURL)).toBe(objectPath);
  });

  it("normalizeObjectPath returns /objects/... unchanged", () => {
    expect(adapter.normalizeObjectPath("/objects/uploads/abc")).toBe("/objects/uploads/abc");
  });

  // ── Sprint #15: close coverage gap on putBuffer / readObject / normalizeObjectPath catch
  it("putBuffer writes the buffer and returns a valid /objects/... path", async () => {
    const result = await adapter.putBuffer(Buffer.from("direct-write-payload"));
    expect(result.uploadURL).toBe("");
    expect(result.objectPath).toMatch(/^\/objects\/uploads\/[a-f0-9-]{36}$/);
    const objectId = result.objectPath.split("/").pop()!;
    const onDisk = await fsp.readFile(path.join(dir, "uploads", objectId));
    expect(onDisk.toString()).toBe("direct-write-payload");
    // No meta file should exist when contentType is omitted
    await expect(fsp.access(path.join(dir, "uploads", `${objectId}.meta.json`)))
      .rejects.toThrow();
  });

  it("putBuffer with contentType also writes the .meta.json sidecar", async () => {
    const result = await adapter.putBuffer(Buffer.from("ct-payload"), { contentType: "application/x-qvf" });
    const objectId = result.objectPath.split("/").pop()!;
    const meta = JSON.parse(await fsp.readFile(path.join(dir, "uploads", `${objectId}.meta.json`), "utf8"));
    expect(meta).toEqual({ contentType: "application/x-qvf" });
  });

  it("readObject round-trips a putBuffer-written object", async () => {
    const { objectPath } = await adapter.putBuffer(Buffer.from("round-trip-bytes"));
    const buf = await adapter.readObject(objectPath);
    expect(buf.toString()).toBe("round-trip-bytes");
  });

  it("readObject throws ObjectNotFoundError for malformed paths", async () => {
    await expect(adapter.readObject("/objects/something-else"))
      .rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("readObject throws ObjectNotFoundError when the file does not exist on disk", async () => {
    // Valid UUID format passes the regex, but no file was ever written
    await expect(adapter.readObject("/objects/uploads/00000000-0000-0000-0000-000000000000"))
      .rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("normalizeObjectPath returns the original URL when token verification fails", () => {
    // Garbled token → verifyToken throws → catch returns rawPath unchanged.
    // Exercises the line 178 branch.
    const garbled = "http://localhost:5000/api/local-uploads/this-is-not-a-valid-token";
    expect(adapter.normalizeObjectPath(garbled)).toBe(garbled);
  });

  it("normalizeObjectPath returns the original path when no token segment matches", () => {
    // Exercises the final `return rawPath` (line 181) for non-matching paths
    expect(adapter.normalizeObjectPath("/some/other/path")).toBe("/some/other/path");
  });

  describe("Task #293 — deleteObject (retention purge)", () => {
    const uploadsPath = (name: string) => path.join(dir, "uploads", name);

    it("deletes the blob plus meta/envelope sidecars and crash-orphan tmps", async () => {
      const { objectPath } = await adapter.getUploadURL();
      const objectId = objectPath.split("/").pop()!;
      await adapter.writeUpload(objectId, Readable.from(Buffer.from("phi bytes")), "text/plain");
      // Simulate the full sidecar family, including crash orphans.
      await fsp.writeFile(uploadsPath(`${objectId}.env.json`), "{}", "utf8");
      await fsp.writeFile(uploadsPath(`${objectId}.tmp`), "torn", "utf8");
      await fsp.writeFile(uploadsPath(`${objectId}.env.json.tmp`), "torn", "utf8");

      await adapter.deleteObject(objectPath);

      for (const suffix of ["", ".meta.json", ".env.json", ".tmp", ".env.json.tmp"]) {
        await expect(fsp.access(uploadsPath(`${objectId}${suffix}`))).rejects.toMatchObject({
          code: "ENOENT",
        });
      }
    });

    it("is idempotent — deleting an object that never existed resolves", async () => {
      await expect(
        adapter.deleteObject("/objects/uploads/00000000-0000-0000-0000-000000000000"),
      ).resolves.toBeUndefined();
    });

    it("silently no-ops on non-/objects/ paths (legacy markers)", async () => {
      await expect(adapter.deleteObject("/temp/whatever.qvd")).resolves.toBeUndefined();
      await expect(adapter.deleteObject("/qlik-import/batch-1")).resolves.toBeUndefined();
      await expect(adapter.deleteObject("not-a-path")).resolves.toBeUndefined();
    });

    it("propagates real fs failures so the caller never falsely records 'purged'", async () => {
      const objectId = "11111111-2222-3333-4444-555555555555";
      // A DIRECTORY at the blob path makes non-recursive rm fail with a
      // real (non-ENOENT) error — exactly the class that must propagate.
      await fsp.mkdir(uploadsPath(objectId), { recursive: true });
      await fsp.writeFile(path.join(uploadsPath(objectId), "child"), "x", "utf8");
      await expect(adapter.deleteObject(`/objects/uploads/${objectId}`)).rejects.toThrow();
    });

    it("honors an already-aborted deletion signal", async () => {
      const controller = new AbortController();
      controller.abort();
      await expect(adapter.deleteObject(
        "/objects/uploads/00000000-0000-0000-0000-000000000000",
        { signal: controller.signal },
      )).rejects.toMatchObject({ name: "AbortError" });
    });

    it("inspects the full artifact family and classifies unmanaged paths", async () => {
      const id = "11111111-2222-3333-4444-555555555555";
      const objectPath = `/objects/uploads/${id}`;
      expect(await adapter.inspectPurgeObject(objectPath)).toBe("absent");
      await fsp.mkdir(path.dirname(uploadsPath(`${id}.env.json.tmp`)), { recursive: true });
      await fsp.writeFile(uploadsPath(`${id}.env.json.tmp`), "orphan");
      expect(await adapter.inspectPurgeObject(objectPath)).toBe("present");
      expect(await adapter.inspectPurgeObject("/temp/legacy")).toBe("unmanaged");
    });
  });
});
