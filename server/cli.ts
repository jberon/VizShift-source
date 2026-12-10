/**
 * VizShift operator CLI.
 *
 * The single entry point for the things an operator has to do from a
 * shell rather than the web UI. Today that is exactly one thing:
 * bootstrap the first administrator on a fresh install.
 *
 * Why this exists:
 *   A fresh SQL Server install starts with an empty database. The public
 *   `/api/auth/register` endpoint deliberately refuses to mint `admin`
 *   accounts (it only allows `viewer` / `analyst`), and `server/seed.ts`
 *   is a no-op on SQL Server. Without this CLI there is no supported way
 *   to create the first admin — and every admin-gated surface (user
 *   management, AI credentials, the go-live readiness wizard) is
 *   unreachable.
 *
 * Unlike `scripts/e2e-bootstrap.ts` (which refuses to run in production
 * and provisions a well-known test password), this command is the
 * production-blessed path: it never ships a default password and is safe
 * to run against the live database.
 *
 * Invocation:
 *   - Local / evaluation install (no build):
 *       npx tsx server/cli.ts create-admin
 *   - Built / docker install:
 *       node dist/cli.cjs create-admin
 *
 * Flags (any omitted value is prompted for when stdin is a TTY):
 *   --username <name>      3-50 chars, [A-Za-z0-9_.-]
 *   --email <addr>         optional
 *   --password <secret>    >= 8 chars (prompted hidden if omitted)
 *   --role <admin|analyst|viewer>   default: admin
 *   --yes                  skip the "an admin already exists" confirmation
 *
 * Reads env: MSSQL_CONNECTION_STRING (required).
 */
import "./loadEnv";
import { createInterface } from "node:readline";
import { z } from "zod";
import { storage } from "./storage";
import { hashPassword } from "./middleware/auth";
import { getSecretSync } from "./services/secrets/provider";

type Role = "admin" | "analyst" | "viewer";

export const usernameSchema = z
  .string()
  .min(3, "Username must be at least 3 characters")
  .max(50, "Username must be at most 50 characters")
  .regex(
    /^[a-zA-Z0-9_.-]+$/,
    "Username can only contain letters, numbers, underscores, dots, and hyphens",
  );
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");
export const emailSchema = z.string().email("Invalid email format");
export const roleSchema = z.enum(["admin", "analyst", "viewer"]);

export function parseFlags(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function isTty(): boolean {
  return Boolean(process.stdin.isTTY);
}

function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/** Prompt without echoing keystrokes (for passwords). */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(question);
    const rl = createInterface({ input: stdin, output: stdout });
    // Mute echo: intercept the output stream the readline interface writes to.
    const muted = { muted: true };
    const realWrite = (stdout.write as any).bind(stdout);
    (stdout.write as any) = (chunk: any, ...rest: any[]) => {
      if (muted.muted && typeof chunk === "string" && chunk !== question) {
        return true;
      }
      return realWrite(chunk, ...rest);
    };
    rl.question("", (answer) => {
      (stdout.write as any) = realWrite;
      rl.close();
      stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

async function resolveValue(
  flagValue: string | boolean | undefined,
  label: string,
  opts: { hidden?: boolean; required?: boolean; fallback?: string } = {},
): Promise<string | undefined> {
  if (typeof flagValue === "string" && flagValue.length > 0) return flagValue;
  if (!isTty()) {
    if (opts.fallback !== undefined) return opts.fallback;
    if (opts.required) {
      throw new Error(
        `Missing --${label}. In a non-interactive shell every required value must be passed as a flag.`,
      );
    }
    return undefined;
  }
  const answer = opts.hidden
    ? await promptHidden(`${label}: `)
    : await prompt(`${label}: `);
  if (answer.length === 0) return opts.fallback;
  return answer;
}

function fail(message: string): never {
  // eslint-disable-next-line no-console
  console.error(`\n  ✖ ${message}\n`);
  process.exit(1);
}

async function createAdmin(flags: Record<string, string | boolean>): Promise<void> {
  if (!getSecretSync("MSSQL_CONNECTION_STRING")) {
    fail(
      "MSSQL_CONNECTION_STRING is not set. Point it at your SQL Server database and try again.",
    );
  }

  // eslint-disable-next-line no-console
  console.log("\n  VizShift — create administrator\n  ──────────────────────────────");

  const username = await resolveValue(flags.username, "username", { required: true });
  const usernameCheck = usernameSchema.safeParse(username);
  if (!usernameCheck.success) fail(usernameCheck.error.issues[0].message);

  const emailRaw = await resolveValue(flags.email, "email (optional)");
  let email: string | null = null;
  if (emailRaw) {
    const emailCheck = emailSchema.safeParse(emailRaw);
    if (!emailCheck.success) fail(emailCheck.error.issues[0].message);
    email = emailCheck.data;
  }

  const roleRaw = await resolveValue(flags.role, "role", { fallback: "admin" });
  const roleCheck = roleSchema.safeParse(roleRaw ?? "admin");
  if (!roleCheck.success) fail("role must be one of: admin, analyst, viewer");
  const role: Role = roleCheck.data;

  const password = await resolveValue(flags.password, "password", {
    hidden: true,
    required: true,
  });
  const passwordCheck = passwordSchema.safeParse(password);
  if (!passwordCheck.success) fail(passwordCheck.error.issues[0].message);

  if (isTty() && typeof flags.password !== "string") {
    const confirm = await promptHidden("confirm password: ");
    if (confirm !== password) fail("Passwords did not match.");
  }

  const existingByName = await storage.getUserByUsername(usernameCheck.data);
  if (existingByName) {
    fail(`A user named "${usernameCheck.data}" already exists. Pick a different username.`);
  }

  if (role === "admin" && !flags.yes) {
    const users = await storage.getUsers();
    const admins = users.filter((u) => u.role === "admin");
    if (admins.length > 0 && isTty()) {
      const answer = await prompt(
        `\n  ${admins.length} admin account(s) already exist. Create another? (y/N): `,
      );
      if (answer.toLowerCase() !== "y" && answer.toLowerCase() !== "yes") {
        // eslint-disable-next-line no-console
        console.log("  Aborted — no changes made.\n");
        process.exit(0);
      }
    }
  }

  const hashed = await hashPassword(passwordCheck.data);
  const user = await storage.createUser({
    username: usernameCheck.data,
    password: hashed,
    role,
    email,
  } as Parameters<typeof storage.createUser>[0]);

  // eslint-disable-next-line no-console
  console.log(
    `\n  ✔ Created ${role} "${user.username}".` +
      `\n\n  Next steps:` +
      `\n    1. Start VizShift (npm run dev, or your production start command).` +
      `\n    2. Sign in at http://localhost:5000 with this account.` +
      `\n    3. Open the Go-Live Cockpit at /go-live — it` +
      `\n       auto-detects what is configured and walks you through the rest.\n`,
  );
  process.exit(0);
}

async function measureFidelity(
  sub: string | undefined,
  flags: Record<string, string | boolean>,
): Promise<void> {
  if (!getSecretSync("MSSQL_CONNECTION_STRING")) {
    fail(
      "MSSQL_CONNECTION_STRING is not set. Point it at your SQL Server database and try again.",
    );
  }
  const json = flags.json === true || flags.json === "true";
  const { resolveMeasureFidelityReadinessLive } = await import(
    "./services/measureFidelitySettings"
  );
  const { formatReadinessLines, formatRunSummaryLines } = await import(
    "./services/measureFidelitySelfTest"
  );

  if (sub === undefined || sub === "status") {
    // Shared with the go-live readiness wizard so the CLI and UI can never
    // drift on how the comparator config resolves.
    const readiness = await resolveMeasureFidelityReadinessLive();
    if (json) {
      // eslint-disable-next-line no-console
      console.log(JSON.stringify(readiness, null, 2));
    } else {
      // eslint-disable-next-line no-console
      console.log("\n" + formatReadinessLines(readiness).join("\n") + "\n");
    }
    process.exit(readiness.wouldRun ? 0 : 1);
  }

  if (sub === "run") {
    const jobId = typeof flags.job === "string" ? flags.job : undefined;
    if (!jobId) fail("Missing --job <conversionJobId>. Pass a representative migrated dashboard's job id.");
    const { runMeasureFidelity } = await import("./services/measureFidelityRunner");
    const outcome = await runMeasureFidelity({ jobId: jobId as string });
    const agg = await storage
      .getMeasureFidelityAggregate(jobId as string)
      .catch(() => null);
    if (json) {
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ jobId, outcome, aggregate: agg }, null, 2));
    } else {
      // eslint-disable-next-line no-console
      console.log(
        "\n" + formatRunSummaryLines(jobId as string, outcome, agg).join("\n") + "\n",
      );
    }
    // Exit non-zero when no measured numbers were produced so CI /
    // go-live scripts can gate on it.
    const measured = !!agg && agg.total > 0 && agg.dataMatchPct != null;
    process.exit(measured ? 0 : 1);
  }

  fail(`Unknown 'measure-fidelity' subcommand: "${sub}". Use 'status' or 'run --job <id>'.`);
}

function printHelp(): void {
  // eslint-disable-next-line no-console
  console.log(
    [
      "",
      "  VizShift operator CLI",
      "",
      "  Usage:",
      "    npx tsx server/cli.ts <command> [flags]    (local / evaluation install)",
      "    node dist/cli.cjs <command> [flags]        (built / docker install)",
      "",
      "  Commands:",
      "    create-admin              Create an administrator (or another role with --role).",
      "    measure-fidelity status   Show resolved Qlik Engine + Power BI XMLA config and",
      "                              whether the measured comparator would run.",
      "    measure-fidelity run      Run the measured comparison for one conversion job and",
      "        --job <id>            print the evaluated data-match % (go-live proof run).",
      "",
      "  create-admin flags:",
      "    --username <name>   3-50 chars: letters, numbers, _ . -",
      "    --email <addr>      optional",
      "    --password <pw>     >= 8 chars (prompted, hidden, if omitted on a TTY)",
      "    --role <role>       admin | analyst | viewer  (default: admin)",
      "    --yes               skip the 'an admin already exists' confirmation",
      "",
      "  measure-fidelity flags:",
      "    --job <id>          conversion job id (required for 'run')",
      "    --json              emit machine-readable JSON (evidence capture)",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);

  switch (command) {
    case "create-admin":
      await createAdmin(flags);
      break;
    case "measure-fidelity":
      await measureFidelity(rest.find((a) => !a.startsWith("--")), flags);
      break;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      printHelp();
      process.exit(0);
      break;
    default:
      // eslint-disable-next-line no-console
      console.error(`\n  ✖ Unknown command: "${command}"`);
      printHelp();
      process.exit(1);
  }
}

// Gated behind VITEST so tests can import the pure helpers above without
// executing the CLI (which would read vitest's argv and call process.exit).
// Mirrors the bootstrap guard in server/index.ts.
if (!process.env.VITEST) {
  main().catch((err) => {
    // eslint-disable-next-line no-console
    console.error("\n  ✖ create-admin failed:", err instanceof Error ? err.message : err, "\n");
    process.exit(1);
  });
}
