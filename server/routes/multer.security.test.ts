/**
 * Real multer parser regressions. These tiny isolated routes deliberately use
 * diskStorage for the abort/descriptor path; production CSV/job uploads use
 * memoryStorage, so their parser tests live alongside their actual routes.
 */
import { afterEach, describe, expect, it } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import request from "supertest";
import http from "node:http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function parserApp(upload: ReturnType<typeof multer>) {
  const app = express();
  app.post("/upload", upload.single("file"), (req, res) =>
    res.json({ fields: Object.keys(req.body), size: req.file?.size ?? null }));
  app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) =>
    res.status(400).json({ code: err.code, error: err.message }));
  return app;
}

async function waitForDiskState(dir: string, empty: boolean) {
  const deadline = Date.now() + 2000;
  while (((await readdir(dir)).length === 0) !== empty) {
    if (Date.now() >= deadline) throw new Error(
      empty ? "partial upload was not removed" : "disk upload never started",
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("real multer multipart security regressions", () => {
  it("bounds oversized array-index field names and handles crafted nested names", async () => {
    const app = parserApp(multer({
      storage: multer.memoryStorage(),
      limits: { fieldNameSize: 64, fields: 3, parts: 4, fileSize: 128 },
    }));
    const index = await request(app).post("/upload")
      .field("4294967294", "value")
      .field("field[4294967294]", "value");
    expect(index.status).toBe(200);
    expect(index.body.fields).toHaveLength(2);

    const oversized = await request(app).post("/upload")
      .field(`field[${"9".repeat(80)}]`, "value");
    expect(oversized.body.code).toBe("LIMIT_FIELD_KEY");
    const crafted = await request(app).post("/upload")
      .field("__proto__[polluted]", "yes")
      .field("constructor[prototype][polluted]", "yes")
      .attach("file", Buffer.from("csv"), "a.csv");
    expect(crafted.status).toBe(200);
    expect(({} as { polluted?: string }).polluted).toBeUndefined();
    expect(crafted.body.size).toBe(3);
  });

  it("does not miss file-size errors while an asynchronous filter is pending", async () => {
    const dir = await mkdtemp(join(tmpdir(), "multer-filter-"));
    dirs.push(dir);
    const upload = multer({
      storage: multer.diskStorage({ destination: dir }),
      limits: { fileSize: 32 },
      fileFilter: (_req, _file, cb) => setTimeout(() => cb(null, true), 20),
    });
    const app = parserApp(upload);
    const res = await request(app).post("/upload")
      .attach("file", Buffer.alloc(256, "a"), "a.csv");
    expect(res.body.code).toBe("LIMIT_FILE_SIZE");
    expect(await readdir(dir)).toEqual([]);
    // A parser error must not poison the next request or leave an open file.
    expect((await request(app).post("/upload")
      .attach("file", Buffer.from("ok"), "a.csv")).status).toBe(200);
  });

  it("closes and unlinks partial disk uploads on real network abort", async () => {
    const dir = await mkdtemp(join(tmpdir(), "multer-abort-"));
    dirs.push(dir);
    let signalAbort!: () => void;
    const aborted = new Promise<void>((resolve) => { signalAbort = resolve; });
    const server = http.createServer((req, res) => {
      req.once("aborted", signalAbort);
      parserApp(multer({ dest: dir }))(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    let timeout: NodeJS.Timeout | undefined;
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("No test listener");
      const client = http.request({
        host: "127.0.0.1", port: address.port, method: "POST", path: "/upload",
        headers: {
          "Content-Type": "multipart/form-data; boundary=abort",
          "Content-Length": "1000000",
        },
      });
      client.on("error", () => {}); // Expected ECONNRESET.
      client.write('--abort\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\n');
      await new Promise<void>((resolve, reject) => {
        client.write(Buffer.alloc(128 * 1024, "a"), (err) => err ? reject(err) : resolve());
      });
      // Confirm the upload actually reached disk before cutting the socket.
      await waitForDiskState(dir, false);
      client.destroy();
      await Promise.race([
        aborted,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("abort did not reach server")), 2000);
        }),
      ]);
      if (timeout) clearTimeout(timeout);
      await waitForDiskState(dir, true);
      const healthy = await request(server).post("/upload")
        .attach("file", Buffer.from("healthy"), "b.csv");
      expect(healthy.status).toBe(200);
    } finally {
      if (timeout) clearTimeout(timeout);
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 8000);
});