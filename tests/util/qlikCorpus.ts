/**
 * Task #82 — Golden-corpus loader + fixture builder.
 *
 * Reads `tests/fixtures/qlik-corpus/manifest.json`, returns one entry
 * per app describing how to instantiate it as a `ConversionJob` for
 * the production conversion pipeline (`generatePBIXFile`). Synthetic
 * fixtures only — no PHI, no real hospital data ships in this
 * repository. The fixtures' `input.json` shape is deliberately the
 * smallest viable `ConversionReport` the pipeline accepts so the
 * harness exercises real translators end-to-end (parsing,
 * dataTypeMapping → DataModelSchema, measures, relationships, theme
 * injection) without depending on the unparseable real `.qvf` binary
 * format.
 *
 * When the customer provides a scrubbed real dashboard, the loader
 * will be extended at that time to accept a `source.qvf` +
 * `parser.json` shape (driving `parseQVDFile`) in addition to today's
 * `input.json` shape — see `docs/conversion-corpus.md` §"Adding a
 * corpus app". Today the loader only understands `input.json`.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CorpusFidelityTarget {
  pixel: number;
  ssim: number;
  combined: number;
}

export interface CorpusAppManifest {
  id: string;
  name: string;
  category: string;
  smoke: boolean;
  fidelityTarget: CorpusFidelityTarget;
  scrubProvenance: "synthetic" | "scrubbed-customer" | "qlik-demo";
  owner: string;
}

export interface CorpusManifest {
  version: number;
  description: string;
  apps: CorpusAppManifest[];
}

export interface CorpusAppInput {
  id: string;
  name: string;
  sourceType: "qvd" | "qvw" | "qvf";
  conversionReport: unknown;
  options?: {
    theme?: { name: string; json: Record<string, unknown> };
  };
}

export interface LoadedCorpusApp {
  manifest: CorpusAppManifest;
  input: CorpusAppInput;
  rootDir: string;
  goldenDir: string;
}

export const CORPUS_ROOT = path.resolve(__dirname, "..", "fixtures", "qlik-corpus");

export function loadManifest(): CorpusManifest {
  const file = path.join(CORPUS_ROOT, "manifest.json");
  return JSON.parse(readFileSync(file, "utf8")) as CorpusManifest;
}

export function loadCorpus(): LoadedCorpusApp[] {
  const manifest = loadManifest();
  return manifest.apps.map((app) => {
    const rootDir = path.join(CORPUS_ROOT, app.id);
    const inputFile = path.join(rootDir, "input.json");
    if (!existsSync(inputFile)) {
      throw new Error(
        `Corpus app '${app.id}' is in manifest.json but '${inputFile}' is missing. ` +
          `Either add the fixture or remove the manifest entry.`,
      );
    }
    const input = JSON.parse(readFileSync(inputFile, "utf8")) as CorpusAppInput;
    return { manifest: app, input, rootDir, goldenDir: path.join(rootDir, "golden") };
  });
}

/** Fixture → mock `ConversionJob` shape `generatePBIXFile` expects. */
export function buildMockJob(app: LoadedCorpusApp): Record<string, unknown> {
  return {
    id: app.input.id,
    name: app.input.name,
    status: "completed",
    userId: "corpus-runner",
    sourceFile: `${app.input.id}.${app.input.sourceType}`,
    sourceType: app.input.sourceType,
    targetFormat: "pbix",
    conversionReport: app.input.conversionReport,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    progress: 100,
    errorMessage: null,
    targetFile: null,
  };
}

/** Sanity: every directory under fixtures/qlik-corpus/ must be in the manifest. */
export function detectOrphanFixtures(): string[] {
  const declared = new Set(loadManifest().apps.map((a) => a.id));
  return readdirSync(CORPUS_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !declared.has(d.name))
    .map((d) => d.name);
}
