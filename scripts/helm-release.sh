#!/usr/bin/env bash
# Digest-only production Helm deploy/rollback with identity evidence.
set -euo pipefail
umask 077

usage() {
  cat >&2 <<'EOF'
usage:
  helm-release.sh deploy --identity FILE --release NAME --namespace NAME [--chart DIR] [--values FILE ...] [--timeout 10m] [--evidence-dir DIR] [--dry-run]
  helm-release.sh rollback --from-evidence FILE --release NAME --namespace NAME [--chart DIR] [--values FILE ...] [--timeout 10m] [--evidence-dir DIR] [--dry-run]
EOF
  exit 2
}

[ $# -gt 0 ] || usage
ACTION="$1"; shift
IDENTITY_FILE=""; FROM_EVIDENCE=""; RELEASE=""; NAMESPACE=""
CHART="./deploy/helm/vizshift"; EVIDENCE_DIR="./evidence"; DRY_RUN=0
TIMEOUT="10m"
VALUES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --identity) [ $# -ge 2 ] || usage; IDENTITY_FILE="$2"; shift 2 ;;
    --from-evidence) [ $# -ge 2 ] || usage; FROM_EVIDENCE="$2"; shift 2 ;;
    --release) [ $# -ge 2 ] || usage; RELEASE="$2"; shift 2 ;;
    --namespace) [ $# -ge 2 ] || usage; NAMESPACE="$2"; shift 2 ;;
    --chart) [ $# -ge 2 ] || usage; CHART="$2"; shift 2 ;;
    --values) [ $# -ge 2 ] || usage; VALUES+=("$2"); shift 2 ;;
    --evidence-dir) [ $# -ge 2 ] || usage; EVIDENCE_DIR="$2"; shift 2 ;;
    --timeout) [ $# -ge 2 ] || usage; TIMEOUT="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) usage ;;
  esac
done

[[ "$ACTION" == deploy || "$ACTION" == rollback ]] || usage
[[ "$RELEASE" =~ ^[a-z0-9]([-a-z0-9]*[a-z0-9])?$ ]] || { echo "invalid release name" >&2; exit 2; }
[[ "$NAMESPACE" =~ ^[a-z0-9]([-a-z0-9]*[a-z0-9])?$ ]] || { echo "invalid namespace" >&2; exit 2; }
[[ "$TIMEOUT" =~ ^[1-9][0-9]*(s|m|h)$ ]] ||
  { echo "timeout must be a positive whole number followed by s, m, or h" >&2; exit 2; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 3; }

mkdir -p "$EVIDENCE_DIR"
STATE="$EVIDENCE_DIR/${NAMESPACE}-${RELEASE}-current-release-identity.json"
TMP_IDENTITY=""
cleanup() { [ -z "$TMP_IDENTITY" ] || rm -f "$TMP_IDENTITY"; }
trap cleanup EXIT

if [ "$ACTION" = deploy ]; then
  [ -n "$IDENTITY_FILE" ] && [ -f "$IDENTITY_FILE" ] || usage
  TARGET="$IDENTITY_FILE"
else
  [ -n "$FROM_EVIDENCE" ] && [ -f "$FROM_EVIDENCE" ] || usage
  jq -e --arg release "$RELEASE" --arg namespace "$NAMESPACE" \
    '.schemaVersion == 1 and .release == $release and .namespace == $namespace and .after != null' \
    "$FROM_EVIDENCE" >/dev/null ||
    { echo "rollback evidence does not belong to this release and namespace" >&2; exit 4; }
  TMP_IDENTITY="$(mktemp)"
  jq -e '.before != null' "$FROM_EVIDENCE" >/dev/null ||
    { echo "rollback evidence has no prior release identity" >&2; exit 4; }
  jq '.before' "$FROM_EVIDENCE" > "$TMP_IDENTITY"
  TARGET="$TMP_IDENTITY"
fi

./node_modules/.bin/tsx scripts/release-identity.ts validate "$TARGET"
REPOSITORY="$(jq -er '.imageRepository' "$TARGET")"
DIGEST="$(jq -er '.digest' "$TARGET")"
[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  { echo "digest must be sha256: followed by exactly 64 lowercase hex characters" >&2; exit 4; }
REGISTRY="${REPOSITORY%%/*}"
IMAGE_NAME="${REPOSITORY#*/}"
if [ "$REGISTRY" = "$REPOSITORY" ] || [ -z "$IMAGE_NAME" ]; then
  echo "imageRepository must include a registry and repository path" >&2
  exit 4
fi

BEFORE_JSON=null

HELM=(helm upgrade --install "$RELEASE" "$CHART" --namespace "$NAMESPACE" --create-namespace
  --set-string "global.imageRegistry=$REGISTRY" --set-string "image.repository=$IMAGE_NAME"
  --set-string "image.digest=$DIGEST" --wait --atomic --timeout "$TIMEOUT")
for file in "${VALUES[@]}"; do HELM+=(--values "$file"); done

if [ "$DRY_RUN" -eq 1 ]; then
  printf '%q ' "${HELM[@]}"
  printf '\n'
  exit 0
fi
command -v helm >/dev/null || { echo "helm is required" >&2; exit 3; }
command -v kubectl >/dev/null || { echo "kubectl is required" >&2; exit 3; }

if ! RELEASES="$(helm list --namespace "$NAMESPACE" --filter "^${RELEASE}$" --short)"; then
  echo "unable to inspect the live Helm release" >&2
  exit 4
fi
HELM_EXISTS=0
[ "$RELEASES" != "$RELEASE" ] || HELM_EXISTS=1

deployment_payload() {
  local component="$1"
  kubectl -n "$NAMESPACE" get deployments \
    -l "app.kubernetes.io/instance=${RELEASE},app.kubernetes.io/component=${component}" \
    -o json
}

verify_workload() {
  local component="$1" expected="$2" phase="$3" payload count images image
  if ! payload="$(deployment_payload "$component")"; then
    echo "$phase: unable to inspect managed $component Deployment" >&2
    return 1
  fi
  if ! count="$(jq -er '.items | length' <<<"$payload")" ||
     ! images="$(jq -er '[.items[].spec.template.spec.containers[].image] | join(" ")' <<<"$payload")"; then
    echo "$phase: invalid response while inspecting managed $component Deployment" >&2
    return 1
  fi
  if [ "$count" -ne 1 ]; then
    echo "$phase: expected exactly one managed $component Deployment, found $count" >&2
    return 1
  fi
  if [ -z "$images" ]; then
    echo "$phase: managed $component Deployment has no containers" >&2
    return 1
  fi
  for image in $images; do
    if [ "$image" != "$expected" ]; then
      echo "$phase: refusing image drift in managed $component Deployment" >&2
      return 1
    fi
  done
}

if [ -f "$STATE" ]; then
  ./node_modules/.bin/tsx scripts/release-identity.ts validate "$STATE"
  BEFORE_JSON="$(cat "$STATE")"
  [ "$HELM_EXISTS" -eq 1 ] ||
    { echo "refusing: identity state exists but the Helm release is absent" >&2; exit 4; }
  CURRENT_REFERENCE="$(jq -er '.imageDigestReference' "$STATE")"
  PRECHECK_OK=1
  verify_workload web "$CURRENT_REFERENCE" "pre-deploy check" || PRECHECK_OK=0
  verify_workload worker "$CURRENT_REFERENCE" "pre-deploy check" || PRECHECK_OK=0
  [ "$PRECHECK_OK" -eq 1 ] || exit 4
  if [ "$ACTION" = rollback ] &&
     ! jq -e --argjson state "$BEFORE_JSON" '.after == $state' "$FROM_EVIDENCE" >/dev/null; then
    echo "refusing stale rollback: evidence after-identity is not the currently recorded identity" >&2
    exit 4
  fi
elif [ "$HELM_EXISTS" -eq 1 ]; then
  echo "refusing: Helm release exists but exact prior identity state is missing: $STATE" >&2
  exit 4
fi

"${HELM[@]}"

TARGET_REFERENCE="$(jq -er '.imageDigestReference' "$TARGET")"
POSTCHECK_OK=1
verify_workload web "$TARGET_REFERENCE" "post-deploy check" || POSTCHECK_OK=0
verify_workload worker "$TARGET_REFERENCE" "post-deploy check" || POSTCHECK_OK=0
[ "$POSTCHECK_OK" -eq 1 ] || exit 5

TIMESTAMP="${VIZSHIFT_TIMESTAMP:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
[[ "$TIMESTAMP" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] ||
  { echo "invalid UTC evidence timestamp" >&2; exit 4; }
AFTER_JSON="$(cat "$TARGET")"
EVIDENCE="$EVIDENCE_DIR/deployment-${TIMESTAMP//[:]/}-${NAMESPACE}-${RELEASE}.json"
jq -n \
  --arg action "$ACTION" --arg release "$RELEASE" --arg namespace "$NAMESPACE" \
  --arg timestamp "$TIMESTAMP" --argjson before "$BEFORE_JSON" --argjson after "$AFTER_JSON" \
  '{schemaVersion:1, action:$action, release:$release, namespace:$namespace, timestamp:$timestamp, before:$before, after:$after}' \
  > "$EVIDENCE"
cp "$TARGET" "$STATE.tmp"
mv "$STATE.tmp" "$STATE"
printf 'deployment evidence: %s\n' "$EVIDENCE"