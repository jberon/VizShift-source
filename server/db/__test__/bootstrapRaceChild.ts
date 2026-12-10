// Child process for the multi-process first-admin bootstrap race test.
// Calls the REAL storage.bootstrapFirstAdmin (barrel db → sqlite provider,
// transaction = BEGIN IMMEDIATE) against the parent's SQLITE_DB_PATH. Two
// of these run concurrently; the parent asserts exactly one prints won:true.
import "../../loadEnv"; // explicit child env (DB_PROVIDER, SQLITE_DB_PATH) wins — loadEnv never overrides
import { storage } from "../../storage";

async function main(): Promise<void> {
  const user = await storage.bootstrapFirstAdmin({
    username: `race-admin-${process.pid}`,
    password: "not-a-real-hash-just-a-race-fixture",
    role: "admin",
  } as never);
  // Last stdout line is the machine-readable verdict for the parent.
  console.log(JSON.stringify({ won: user !== null, id: user?.id ?? null }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
