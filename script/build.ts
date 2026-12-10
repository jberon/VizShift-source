import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile } from "fs/promises";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times. Only list deps that are
// (a) actually present in package.json and (b) actually imported by
// server/worker/watcher entrypoints — bundling unused entries is a
// no-op; bundling absent ones makes esbuild fail.
const allowlist = [
  "date-fns",
  "express",
  "express-rate-limit",
  "express-session",
  "memorystore",
  "multer",
  "openai",
  "passport",
  "passport-local",
  "ws",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  console.log("building worker...");
  await esbuild({
    entryPoints: ["server/worker.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/worker.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      // The worker bundles server/index.ts (for the shared `log` helper).
      // Compiling VIZSHIFT_ENTRY to "worker" statically disables index's
      // API bootstrap (secrets boot, route registration, httpServer.listen)
      // so `node dist/worker.cjs` never opens the API port — listen() uses
      // reusePort, so a second listener on the same host would silently
      // steal a share of API traffic.
      "process.env.VIZSHIFT_ENTRY": '"worker"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  console.log("building watcher...");
  await esbuild({
    entryPoints: ["server/watcher.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/watcher.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  console.log("building cli...");
  await esbuild({
    entryPoints: ["server/cli.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/cli.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // Task #130 — periodic bucket-encryption auditor (Helm CronJob entrypoint).
  console.log("building audit-bucket-encryption...");
  await esbuild({
    entryPoints: ["scripts/audit-bucket-encryption.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/scripts/audit-bucket-encryption.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // Keep recovery smoke tests on the candidate's supported implementation and
  // native dependencies, not a reimplementation or the build host's SQLite ABI.
  console.log("building Windows backup runtime...");
  await esbuild({
    entryPoints: ["packaging/windows/backup-runtime.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    packages: "external",
    outfile: "dist/scripts/windows-backup-runtime.cjs",
    logLevel: "info",
  });
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
