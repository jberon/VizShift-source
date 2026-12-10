import { logger } from "./middleware/logger";

/**
 * Legacy log() helper. Kept so existing call sites (worker, seed,
 * routes) continue to compile, but now delegates to the structured
 * pino logger so every line lands in the same shipping pipeline.
 *
 * Lives in its own leaf module (not `./index`) so shared engine code
 * (e.g. `server/conversion.ts`) can log without dragging in the server
 * entrypoint — importing `./index` from a standalone CLI/script boots
 * the whole API (secrets, sqlite migrations, listen()) as a side effect.
 * `./index` re-exports this for the existing import sites.
 */
export function log(message: string, source = "express") {
  logger.info({ source }, message);
}
