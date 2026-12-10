#!/usr/bin/env bash
# VizShift nightly backup. Designed to run from a systemd timer on the
# database host (NOT inside the app container — backups must not share
# their credential surface with the application).
#
# What it captures:
#   1. SQL Server full backup via `BACKUP DATABASE ... TO DISK` (compressed,
#      checksummed). Companion log backups (RPO ≤ 1h PITR) are produced by
#      a sibling timer that runs `BACKUP LOG` hourly — see docs/backup-restore.md.
#   2. Storage volume snapshot (uploaded sources + generated PBIX outputs).
#   3. .env capture (so a bare-metal rebuild can re-emit configuration).
#
# Retention is enforced by mtime — anything older than RETAIN_DAYS is
# purged. Tune RETAIN_DAYS to your data-classification standard
# for the data being migrated.
#
# The `BACKUP DATABASE` TO DISK path is on the SQL Server *process's*
# filesystem (the bundled Linux container at /var/opt/mssql/backup, or
# whatever mount you point native Windows at). After the backup is
# written, we copy the .bak out to $BACKUP_DIR for off-host shipping.
#
# Exit codes: 0 success, 1 hard failure (any step), 2 partial (storage
# or env captured but the SQL Server backup failed — kept for diagnostic
# value but requires immediate operator attention).
set -euo pipefail
umask 077
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

# ---- config (override via systemd EnvironmentFile or shell exports) ----
BACKUP_DIR="${VIZSHIFT_BACKUP_DIR:-/backups/vizshift}"
COMPOSE_FILE="${VIZSHIFT_COMPOSE_FILE:-/opt/vizshift/docker-compose.yml}"
ENV_FILE="${VIZSHIFT_ENV_FILE:-/opt/vizshift/.env}"
STORAGE_VOLUME="${VIZSHIFT_STORAGE_VOLUME:-/var/lib/docker/volumes/vizshift_storage-data/_data}"
MSSQL_HOST="${VIZSHIFT_MSSQL_HOST:-localhost,1433}"
MSSQL_USER="${VIZSHIFT_MSSQL_USER:-vizshift}"
MSSQL_DB="${VIZSHIFT_MSSQL_DB:-vizshift}"
MSSQL_SERVICE="${VIZSHIFT_MSSQL_SERVICE:-mssql}"
# Path INSIDE the SQL Server container/process where BACKUP DATABASE writes.
MSSQL_BACKUP_DIR_IN_DB="${VIZSHIFT_MSSQL_BACKUP_DIR_IN_DB:-/var/opt/mssql/backup}"
RETAIN_DAYS="${VIZSHIFT_RETAIN_DAYS:-30}"
REQUIRE_ENCRYPTED_BACKUP="${VIZSHIFT_REQUIRE_ENCRYPTED_BACKUP:-false}"
BACKUP_ENCRYPTION_CERTIFICATE="${VIZSHIFT_MSSQL_BACKUP_ENCRYPTION_CERTIFICATE:-}"
: "${MSSQL_PASSWORD:?MSSQL_PASSWORD must be set (used by sqlcmd inside the container)}"

case "$REQUIRE_ENCRYPTED_BACKUP" in
  true|false) ;;
  *) printf '%s\n' "VIZSHIFT_REQUIRE_ENCRYPTED_BACKUP must be exactly true or false" >&2; exit 1 ;;
esac
if [ -n "$BACKUP_ENCRYPTION_CERTIFICATE" ] &&
   [[ ! "$BACKUP_ENCRYPTION_CERTIFICATE" =~ ^[A-Za-z_][A-Za-z0-9_]{0,127}$ ]]; then
  printf '%s\n' "VIZSHIFT_MSSQL_BACKUP_ENCRYPTION_CERTIFICATE is not a valid SQL identifier" >&2
  exit 1
fi
if [ "$REQUIRE_ENCRYPTED_BACKUP" = true ] && [ -z "$BACKUP_ENCRYPTION_CERTIFICATE" ]; then
  printf '%s\n' "Encrypted recovery backup required but no encryption certificate was configured" >&2
  exit 1
fi
if [ -n "$BACKUP_ENCRYPTION_CERTIFICATE" ]; then
  BACKUP_ENCRYPTION_CLAUSE=", ENCRYPTION (ALGORITHM = AES_256, SERVER CERTIFICATE = [$BACKUP_ENCRYPTION_CERTIFICATE])"
else
  BACKUP_ENCRYPTION_CLAUSE=""
fi

DATE="$(date -u +%Y%m%dT%H%M%SZ)"
LOG_TAG="vizshift-backup[${DATE}]"
log() { printf '%s %s\n' "$LOG_TAG" "$*" >&2; }
if [[ ! "$MSSQL_DB" =~ ^[A-Za-z_][A-Za-z0-9_]{0,127}$ ]] ||
   [[ ! "$MSSQL_BACKUP_DIR_IN_DB" =~ ^[A-Za-z0-9_./:-]+$ ]]; then
  log "database identifier or SQL-visible backup directory is unsafe"
  exit 1
fi
if command -v openssl >/dev/null 2>&1; then
  BACKUP_NONCE="$(openssl rand -hex 16)"
else
  BACKUP_NONCE="$(tr -d '-' < /proc/sys/kernel/random/uuid)"
fi
BACKUP_NAME="vizshift_${DATE}_${BACKUP_NONCE}"
[[ "$BACKUP_NAME" =~ ^[A-Za-z0-9_]+$ ]] || { log "could not generate safe backup name"; exit 1; }

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

DUMP_PATH="$BACKUP_DIR/db_${DATE}_${BACKUP_NONCE}.bak"
DUMP_PATH_IN_DB="$MSSQL_BACKUP_DIR_IN_DB/db_${DATE}_${BACKUP_NONCE}.bak"
SOURCE_METADATA_PATH="$BACKUP_DIR/.db_${DATE}_${BACKUP_NONCE}.source-metadata.tmp"
trap 'rm -f "$SOURCE_METADATA_PATH"' EXIT
STORAGE_PATH="$BACKUP_DIR/storage_${DATE}/"
ENV_PATH="$BACKUP_DIR/env_${DATE}.bak"

# ---- 1. SQL Server full backup (compressed + checksum) ----
# SQL Server 2022 images ship sqlcmd under /opt/mssql-tools18 (which defaults
# to encrypted connections, so it needs -C to trust the instance's self-signed
# cert); older images only have /opt/mssql-tools. Detect which one exists —
# this must match the docker-compose healthcheck, which uses mssql-tools18.
SQLCMD_BIN="$(docker compose -f "$COMPOSE_FILE" exec -T "$MSSQL_SERVICE" sh -c \
  'if [ -x /opt/mssql-tools18/bin/sqlcmd ]; then echo /opt/mssql-tools18/bin/sqlcmd; else echo /opt/mssql-tools/bin/sqlcmd; fi' | tr -d '\r')"
SQLCMD_TLS_FLAG=""
case "$SQLCMD_BIN" in *tools18*) SQLCMD_TLS_FLAG="-C" ;; esac

log "starting BACKUP DATABASE → $DUMP_PATH_IN_DB (inside $MSSQL_SERVICE, via $SQLCMD_BIN)"
if [ -z "$BACKUP_ENCRYPTION_CERTIFICATE" ]; then
  log "WARNING: backup encryption is disabled; this backup cannot produce migration recovery evidence"
fi
if docker compose -f "$COMPOSE_FILE" exec -T "$MSSQL_SERVICE" \
     "$SQLCMD_BIN" ${SQLCMD_TLS_FLAG:+"$SQLCMD_TLS_FLAG"} -S "$MSSQL_HOST" -U "$MSSQL_USER" -P "$MSSQL_PASSWORD" \
     -b -r 1 -h -1 -W -w 65535 -s "|" -Q "
       DECLARE @offset_before int = DATEPART(TZOFFSET, SYSDATETIMEOFFSET());
       BACKUP DATABASE [$MSSQL_DB]
       TO DISK = N'$DUMP_PATH_IN_DB'
       WITH FORMAT, INIT, NAME = N'$BACKUP_NAME', COMPRESSION, CHECKSUM${BACKUP_ENCRYPTION_CLAUSE}, STATS = 10;
       DECLARE @offset_after int = DATEPART(TZOFFSET, SYSDATETIMEOFFSET());
       SELECT
         CONVERT(varchar(10), SERVERPROPERTY('ProductMajorVersion')),
         CONVERT(varchar(36), bs.backup_set_uuid),
         CONVERT(varchar(36), bs.family_guid),
         CONVERT(varchar(20), bs.position),
         bs.[type],
         CONVERT(varchar(23), bs.backup_start_date, 121),
         CONVERT(varchar(23), bs.backup_finish_date, 121),
         CONVERT(varchar(10), bs.time_zone),
         CONVERT(varchar(10), @offset_before),
         CONVERT(varchar(10), @offset_after)
       FROM msdb.dbo.backupset AS bs
       INNER JOIN msdb.dbo.backupmediafamily AS bmf
         ON bmf.media_set_id = bs.media_set_id
       WHERE bs.[name] = N'$BACKUP_NAME'
         AND bs.database_name = N'$MSSQL_DB'
         AND bs.[type] = 'D'
         AND bmf.physical_device_name = N'$DUMP_PATH_IN_DB';
     " > "$SOURCE_METADATA_PATH"; then
  chmod 600 "$SOURCE_METADATA_PATH"
  # Copy out of the container's volume to the host backup dir for shipping.
  if docker compose -f "$COMPOSE_FILE" cp "$MSSQL_SERVICE:$DUMP_PATH_IN_DB" "$DUMP_PATH"; then
    chmod 600 "$DUMP_PATH"
    if ! command -v sha256sum >/dev/null 2>&1; then
      log "sha256sum is required to produce the backup integrity sidecar"
      rm -f "$DUMP_PATH"
      DB_OK=0
    elif ! (cd "$BACKUP_DIR" && sha256sum "$(basename "$DUMP_PATH")" > "$(basename "$DUMP_PATH").sha256"); then
      log "could not write SHA-256 sidecar"
      rm -f "$DUMP_PATH" "$DUMP_PATH.sha256"
      DB_OK=0
    elif ! (cd "$PROJECT_DIR" && npx --no-install tsx \
             "$SCRIPT_DIR/mssql-backup-sidecar.ts" write "$DUMP_PATH" "$SOURCE_METADATA_PATH"); then
      log "backup succeeded but strict recovery sidecar publication failed"
      rm -f "$DUMP_PATH.recovery.json"
      DB_OK=0
    else
      chmod 600 "$DUMP_PATH.sha256"
      chmod 600 "$DUMP_PATH.recovery.json"
    DUMP_BYTES="$(stat -c%s "$DUMP_PATH" 2>/dev/null || stat -f%z "$DUMP_PATH")"
    log "BACKUP DATABASE ok ($DUMP_BYTES bytes)"
    DB_OK=1
    fi
  else
    log "BACKUP DATABASE wrote ok but cp out of container FAILED"
    DB_OK=0
  fi
else
  log "BACKUP DATABASE FAILED"
  DB_OK=0
fi

# ---- 2. Storage volume rsync (snapshot semantics via --link-dest the day before) ----
if [ -d "$STORAGE_VOLUME" ]; then
  log "rsyncing storage volume → $STORAGE_PATH"
  PREV_LINK=""
  PREV="$(find "$BACKUP_DIR" -maxdepth 1 -type d -name 'storage_*' \
          ! -name "storage_${DATE}" -printf '%T@ %p\n' 2>/dev/null \
          | sort -nr | head -n1 | awk '{print $2}')"
  [ -n "$PREV" ] && PREV_LINK="--link-dest=$PREV"
  rsync -aH --delete $PREV_LINK "$STORAGE_VOLUME/" "$STORAGE_PATH"
  log "storage rsync ok"
else
  log "storage volume $STORAGE_VOLUME not found — skipping (likely a DB-only host)"
fi

# ---- 3. .env capture ----
if [ -f "$ENV_FILE" ]; then
  cp "$ENV_FILE" "$ENV_PATH"
  chmod 600 "$ENV_PATH"
  log "env captured → $ENV_PATH"
fi

# ---- 4. Retention sweep ----
log "purging entries older than $RETAIN_DAYS days"
find "$BACKUP_DIR" -maxdepth 1 -name 'db_*.bak'     -mtime "+$RETAIN_DAYS" -delete || true
find "$BACKUP_DIR" -maxdepth 1 -name 'db_*.bak.sha256' -mtime "+$RETAIN_DAYS" -delete || true
find "$BACKUP_DIR" -maxdepth 1 -name 'db_*.bak.recovery.json' -mtime "+$RETAIN_DAYS" -delete || true
find "$BACKUP_DIR" -maxdepth 1 -name 'env_*.bak'    -mtime "+$RETAIN_DAYS" -delete || true
find "$BACKUP_DIR" -maxdepth 1 -type d -name 'storage_*' -mtime "+$RETAIN_DAYS" -exec rm -rf {} + || true

if [ "$DB_OK" -eq 1 ]; then
  log "DONE ok"
  exit 0
else
  log "DONE partial (BACKUP DATABASE failed)"
  exit 2
fi
