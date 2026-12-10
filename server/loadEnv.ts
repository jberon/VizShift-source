/**
 * Zero-dependency `.env` loader (side-effecting import).
 *
 * Why this exists:
 *   VizShift intentionally has no `dotenv` dependency. On Replit the
 *   platform injects environment variables directly, so nothing needs to
 *   read a `.env` file. But the on-prem single-VM flow (`setup.ps1` /
 *   `install.sh`, and the bundled `LOCAL_SETUP.md`) *writes* a `.env`
 *   and then runs the app with `tsx`/`node`, neither of which loads
 *   `.env` automatically. Without this loader the freshly-generated
 *   `MSSQL_CONNECTION_STRING` is never seen and the app — and the
 *   `create-admin` CLI — fail to start.
 *
 * Behavior:
 *   - Loads the file named by `DOTENV_PATH` (default `.env`) relative to
 *     the current working directory, if it exists. Missing file = no-op.
 *   - Parses simple `KEY=VALUE` lines. Splits on the FIRST `=` only, so
 *     ADO-style connection strings (which contain `=` and `;`) survive
 *     intact. Supports `#` comments, blank lines, an optional `export `
 *     prefix, and surrounding single/double quotes.
 *   - NEVER overrides a variable already present in `process.env`, so
 *     platform-injected secrets (Replit, container env, CI) always win
 *     over the file. This makes the import safe to run everywhere.
 *
 * Import this FIRST, before any module that reads configuration.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Pure parser for `.env` contents. Exported for testing. Splits each
 * line on the FIRST `=` so ADO connection strings (which contain `=`
 * and `;`) survive intact.
 */
export function parseDotenv(contents: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of contents.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice("export ".length).trim();

    const eq = line.indexOf("=");
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    out[key] = stripQuotes(line.slice(eq + 1).trim());
  }
  return out;
}

function stripQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

export function loadEnvFile(): void {
  const path = resolve(process.cwd(), process.env.DOTENV_PATH || ".env");
  if (!existsSync(path)) return;
  // The packaged launcher is the sole configuration authority. Refuse an
  // app-side dotenv file before reading even one byte: otherwise a copied
  // source-install .env could silently replace the launcher's bounded local
  // runtime with hosted credentials or an external database. Do not include
  // file contents (or even parsed key names) in this error.
  if (process.env.VIZSHIFT_DESKTOP === "1") {
    throw new Error(
      "Refusing packaged desktop startup because an application .env file exists",
    );
  }

  let contents: string;
  try {
    contents = readFileSync(path, "utf8");
  } catch {
    return;
  }

  mergeEnv(process.env as Record<string, string | undefined>, parseDotenv(contents));
}

/**
 * Apply parsed `.env` values onto a target env object WITHOUT overriding any
 * key already present — platform-injected secrets (Replit, container, CI)
 * always win over the file. Exported for testing.
 */
export function mergeEnv(
  target: Record<string, string | undefined>,
  parsed: Record<string, string>,
): void {
  for (const [key, value] of Object.entries(parsed)) {
    if (key in target) continue;
    target[key] = value;
  }
}

loadEnvFile();
