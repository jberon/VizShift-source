// Child process for the multi-process watch-folder claim race test.
// Claims the SAME (folder_path, sha256) slot as its sibling through the
// REAL storage.claimWatchFolderIngestSlot (sqlite branch: INSERT … ON
// CONFLICT DO NOTHING RETURNING). The parent asserts "first writer wins":
// exactly one child prints inserted:true and both see the same canonical row.
import "../../loadEnv"; // explicit child env wins — loadEnv never overrides
import { storage } from "../../storage";

async function main(): Promise<void> {
  const claim = await storage.claimWatchFolderIngestSlot({
    folderPath: process.env.RACE_FOLDER ?? "/watch/race",
    filePath: `/watch/race/from-pid-${process.pid}.qvf`,
    fileName: `from-pid-${process.pid}.qvf`,
    sha256: process.env.RACE_SHA ?? "a".repeat(64),
    sizeBytes: 1234,
    host: `host-${process.pid}`,
  } as never);
  console.log(
    JSON.stringify({
      inserted: claim.inserted,
      id: claim.ingest.id,
      fileName: claim.ingest.fileName,
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
