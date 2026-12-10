// Child process for the first-boot migration race test. Runs the real
// boot-time auto-migration against a fresh shared SQLITE_DB_PATH; the
// parent launches two concurrently and asserts exactly-once application.
import "../../loadEnv"; // explicit child env wins — loadEnv never overrides
import { ensureSqliteReady } from "../sqliteBoot";

ensureSqliteReady().catch((err) => {
  console.error(err);
  process.exit(1);
});
