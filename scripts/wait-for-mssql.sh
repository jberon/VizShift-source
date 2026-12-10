#!/usr/bin/env bash

set -uo pipefail

endpoint="${MSSQL_READY_ENDPOINT:-localhost,1433}"
user="${MSSQL_READY_USER:-sa}"
password="${MSSQL_READY_PASSWORD:-CiTest!Pass123}"
probe_query="${MSSQL_READY_QUERY:-SELECT 1}"
attempts="${MSSQL_READY_ATTEMPTS:-40}"
delay_seconds="${MSSQL_READY_DELAY_SECONDS:-3}"
command_timeout="${MSSQL_READY_COMMAND_TIMEOUT_SECONDS:-10}"
container_id="${MSSQL_CONTAINER_ID:-}"

validate_integer() {
  local name="$1"
  local value="$2"
  local minimum="$3"
  local maximum="$4"

  if [[ ! "$value" =~ ^[0-9]+$ ]] ||
    ((10#$value < minimum || 10#$value > maximum)); then
    printf 'mssql readiness: %s must be an integer from %d to %d (received %q)\n' \
      "$name" "$minimum" "$maximum" "$value" >&2
    exit 2
  fi
}

# Keep accidental configuration errors from producing an effectively unbounded CI job.
validate_integer MSSQL_READY_ATTEMPTS "$attempts" 1 1000
validate_integer MSSQL_READY_DELAY_SECONDS "$delay_seconds" 0 3600
validate_integer MSSQL_READY_COMMAND_TIMEOUT_SECONDS "$command_timeout" 1 300
attempts=$((10#$attempts))
delay_seconds=$((10#$delay_seconds))
command_timeout=$((10#$command_timeout))
# TERM is followed by KILL after one second so even a command that ignores TERM
# cannot defeat the wall-clock bound.
timeout_args=(--kill-after=1s "${command_timeout}s")
per_command_budget=$((command_timeout + 1))

diagnostic_file="$(mktemp)"
trap 'rm -f "$diagnostic_file"' EXIT

redact_password() {
  local text="$1"
  if [[ -n "$password" ]]; then
    text="${text//"$password"/[REDACTED]}"
  fi
  printf '%s' "$text"
}

sqlcmd_args=(-S "$endpoint" -U "$user" -P "$password" -C)
ready_attempt=0

emit_docker_diagnostics() {
  if [[ -z "$container_id" ]]; then
    return
  fi

  printf 'Docker diagnostics for MSSQL container %s:\n' "$container_id" >&2
  if ! command -v docker >/dev/null 2>&1; then
    printf '%s\n' 'docker command is unavailable; original readiness failure is unchanged' >&2
    return
  fi

  docker_diagnostic="$(
    timeout "${timeout_args[@]}" docker inspect \
      --format 'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}unavailable{{end}}' \
      -- "$container_id" 2>&1
  )"
  docker_inspect_status=$?
  redact_password "$docker_diagnostic" >&2
  printf '\n' >&2
  if ((docker_inspect_status != 0)); then
    if ((docker_inspect_status == 124 || docker_inspect_status == 137)); then
      printf 'docker inspect timed out after %d seconds; continuing diagnostics\n' \
        "$command_timeout" >&2
    else
      printf 'docker inspect failed (exit %d); continuing diagnostics\n' \
        "$docker_inspect_status" >&2
    fi
  fi

  docker_diagnostic="$(
    timeout "${timeout_args[@]}" docker logs --tail 100 "$container_id" 2>&1
  )"
  docker_logs_status=$?
  redact_password "$docker_diagnostic" >&2
  printf '\n' >&2
  if ((docker_logs_status != 0)); then
    if ((docker_logs_status == 124 || docker_logs_status == 137)); then
      printf 'docker logs timed out after %d seconds; original readiness failure is unchanged\n' \
        "$command_timeout" >&2
    else
      printf 'docker logs failed (exit %d); original readiness failure is unchanged\n' \
        "$docker_logs_status" >&2
    fi
  fi
}

report_sqlcmd_failure() {
  local heading="$1"
  local diagnostic="$2"

  printf '%s\n' "$heading" >&2
  printf '%s\n' 'final sqlcmd error:' >&2
  if [[ -n "$diagnostic" ]]; then
    redact_password "$diagnostic" >&2
    printf '\n' >&2
  else
    printf '%s\n' '(sqlcmd produced no diagnostic output)' >&2
  fi
  emit_docker_diagnostics
}

for ((attempt = 1; attempt <= attempts; attempt++)); do
  : >"$diagnostic_file"
  if timeout "${timeout_args[@]}" \
    sqlcmd "${sqlcmd_args[@]}" -Q "$probe_query" >"$diagnostic_file" 2>&1; then
    ready_attempt="$attempt"
    break
  else
    probe_status=$?
    if ((probe_status == 124 || probe_status == 137)); then
      printf '\nsqlcmd probe timed out after %d seconds\n' \
        "$command_timeout" >>"$diagnostic_file"
    fi
  fi

  if ((attempt < attempts)); then
    sleep "$delay_seconds"
  fi
done

if ((ready_attempt == 0)); then
  elapsed_budget=$((attempts * per_command_budget + (attempts - 1) * delay_seconds))
  final_diagnostic="$(cat "$diagnostic_file")"
  report_sqlcmd_failure \
    "mssql readiness failed after $attempts attempts (polling budget: up to $elapsed_budget seconds)" \
    "$final_diagnostic"
  exit 1
fi

printf 'mssql ready after %d attempt(s); running final server-version assertion\n' \
  "$ready_attempt"
# This deliberately remains visible and authoritative: a successful polling probe alone
# must never allow the readiness step to fall through green.
if timeout "${timeout_args[@]}" \
  sqlcmd "${sqlcmd_args[@]}" -Q 'SELECT @@VERSION' >"$diagnostic_file" 2>&1; then
  assertion_status=0
else
  assertion_status=$?
fi
assertion_diagnostic="$(cat "$diagnostic_file")"
if ((assertion_status != 0)); then
  if ((assertion_status == 124 || assertion_status == 137)); then
    assertion_diagnostic+=$'\n'"sqlcmd final assertion timed out after $command_timeout seconds"
  fi
  report_sqlcmd_failure \
    "mssql readiness final SELECT @@VERSION assertion failed (exit $assertion_status)" \
    "$assertion_diagnostic"
  exit 1
fi
if [[ -n "$assertion_diagnostic" ]]; then
  redact_password "$assertion_diagnostic"
  printf '\n'
fi
