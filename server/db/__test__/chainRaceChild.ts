// Child process for the multi-process audit-chain race test. Appends N
// rows through the REAL appendAuditLog path (barrel db → sqlite provider)
// against the SQLITE_DB_PATH the parent points at. Two of these run
// concurrently; the parent then proves the chain never forked.
import "../../loadEnv"; // explicit child env (DB_PROVIDER, SQLITE_DB_PATH) wins — loadEnv never overrides
import { appendAuditLog } from "../../audit/chain";

async function main(): Promise<void> {
  const n = Number(process.env.RACE_APPENDS ?? "15");
  for (let i = 0; i < n; i++) {
    await appendAuditLog({
      jobId: null,
      action: "file_uploaded",
      details: { pid: process.pid, i },
      ipAddress: null,
      userAgent: "race-child",
      userId: null,
      username: "race-child",
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
