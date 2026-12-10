// Portable exports of the supported backup implementation. The Windows smoke
// harness loads this from the candidate package in a credential-free child,
// with explicit paths in a disposable runner directory. No CLI or server boots.
export { restoreSqliteBackup } from "../../scripts/sqlite-backup";
export { encryptSqliteBackup, decryptSqliteBackup } from "../../scripts/sqlite-encrypted-backup";