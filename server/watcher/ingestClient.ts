/**
 * Ingest client — POSTs a single file to /api/uploads/from-watcher with
 * service-token auth. Returns the parsed response or throws.
 */
import { createReadStream } from "fs";
import { createHash } from "crypto";
import { Readable } from "stream";
import type { FolderConfig } from "./config";
import type { CandidateFile } from "./scanner";

export type IngestResult =
  | { duplicate: true; jobId: string | null; ingestId: string }
  | { duplicate: false; jobId: string; ingestId: string; sha256: string };

export async function hashFile(path: string): Promise<string> {
  const h = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    createReadStream(path)
      .on("data", (c) => h.update(c))
      .on("end", () => resolve())
      .on("error", reject);
  });
  return h.digest("hex");
}

export type IngestOpts = {
  apiBase: string;
  serviceToken: string;
  host: string;
  fetchImpl?: typeof fetch;
};

export async function ingestFile(
  candidate: CandidateFile,
  folder: FolderConfig,
  opts: IngestOpts,
): Promise<IngestResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sha = await hashFile(candidate.filePath);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.serviceToken}`,
    "Content-Type": "application/octet-stream",
    "Content-Length": String(candidate.sizeBytes),
    "X-Watch-Folder": candidate.folderPath,
    "X-Watch-File-Path": candidate.filePath,
    "X-Watch-File-Name": candidate.fileName,
    "X-Watch-Size": String(candidate.sizeBytes),
    "X-Watch-Sha256": sha,
    "X-Watch-Host": opts.host,
    "X-Watch-Priority": folder.priority ?? "normal",
  };
  if (folder.project) headers["X-Watch-Project"] = folder.project;
  if (folder.department) headers["X-Watch-Department"] = folder.department;

  const body = Readable.toWeb(createReadStream(candidate.filePath)) as unknown as ReadableStream;
  const res = await fetchImpl(`${opts.apiBase}/api/uploads/from-watcher`, {
    method: "POST",
    headers,
    body,
    // @ts-expect-error - duplex required for streaming bodies in undici / node fetch
    duplex: "half",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`ingest failed ${res.status}: ${text}`);
  }
  return (await res.json()) as IngestResult;
}
