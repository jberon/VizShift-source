#!/usr/bin/env bash
# VizShift Helm-chart smoke test.
# =================================
#
# Brings up the chart on a local kind/k3d cluster (or an existing
# kubectl-reachable cluster if KUBECONFIG already points somewhere),
# waits for the web + worker pods to be Ready, runs an `/api/health` probe,
# checks the worker queue-depth metric, and verifies PVC data survives a web
# pod replacement. The full
# happy-path conversion smoke runs from the operator host (see
# scripts/dr-exercise.sh) where tsx + scripts/load-test-queue.ts are
# available — the production pod image is `npm ci --omit=dev` and does
# not ship tsx, and the security context mounts the rootfs read-only.
#
# Used by:
#   - manual: `bash scripts/helm-smoke.sh` from a dev box with kind installed
#   - CI:     `.github/workflows/helm.yml` after `kind create cluster`
#
# Exit codes:
#   0  PASS
#   1  install failed
#   2  pods never reached Ready
#   3  smoke assertion failed
#   4  required tooling missing (kubectl/helm/curl/grep)
set -euo pipefail

RELEASE="${1:-vizshift}"
NAMESPACE="${2:-vizshift}"
TIMEOUT="${HELM_SMOKE_TIMEOUT:-600s}"
CHART_DIR="$(cd "$(dirname "$0")/.." && pwd)/deploy/helm/vizshift"
STATIC_PV="${HELM_SMOKE_STATIC_PV:-false}"
STATIC_PV_NAME=""
STATIC_SC_NAME=""
PF_PID=""
WPF_PID=""

log() { printf '[helm-smoke] %s\n' "$*" >&2; }

cleanup() {
  local status=$?
  if [[ -n "$PF_PID" ]]; then kill "$PF_PID" 2>/dev/null || true; fi
  if [[ -n "$WPF_PID" ]]; then kill "$WPF_PID" 2>/dev/null || true; fi
  if [[ "$STATIC_PV" == "true" ]]; then
    log "cleaning disposable smoke resources"
    helm uninstall "$RELEASE" -n "$NAMESPACE" --wait >/dev/null 2>&1 || true
    kubectl delete namespace "$NAMESPACE" --wait=true >/dev/null 2>&1 || true
    [[ -z "$STATIC_PV_NAME" ]] || kubectl delete pv "$STATIC_PV_NAME" --wait=false >/dev/null 2>&1 || true
    [[ -z "$STATIC_SC_NAME" ]] || kubectl delete storageclass "$STATIC_SC_NAME" >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT

# ---- 0. tool check -----------------------------------------------------
for tool in kubectl helm curl grep; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    log "FATAL: $tool not on PATH"; exit 4
  fi
done

# kind has no dynamic provisioner. CI opts into a release-unique static
# hostPath PV/storage class; normal operator clusters are never modified.
HELM_STORAGE_ARGS=()
if [[ "$STATIC_PV" == "true" ]]; then
  SAFE_ID="$(printf '%s-%s-%s' "$NAMESPACE" "$RELEASE" "$$" | tr -cs 'a-zA-Z0-9-' '-' | tr '[:upper:]' '[:lower:]' | cut -c1-40)"
  STATIC_PV_NAME="vizshift-smoke-${SAFE_ID}"
  STATIC_SC_NAME="vizshift-smoke-${SAFE_ID}"
  kubectl create namespace "$NAMESPACE" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
  cat <<EOF | kubectl apply -f - >/dev/null
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: ${STATIC_SC_NAME}
  labels:
    app.kubernetes.io/managed-by: vizshift-helm-smoke
provisioner: kubernetes.io/no-provisioner
volumeBindingMode: Immediate
---
apiVersion: v1
kind: PersistentVolume
metadata:
  name: ${STATIC_PV_NAME}
  labels:
    app.kubernetes.io/managed-by: vizshift-helm-smoke
spec:
  capacity:
    storage: 10Gi
  accessModes:
    - ReadWriteOnce
  persistentVolumeReclaimPolicy: Retain
  storageClassName: ${STATIC_SC_NAME}
  hostPath:
    path: /var/local/vizshift/${STATIC_PV_NAME}
    type: DirectoryOrCreate
EOF
  HELM_STORAGE_ARGS=(--set-string "persistence.storageClass=${STATIC_SC_NAME}")
fi

# ---- 1. install --------------------------------------------------------
# Explicit non-production profile plus throwaway secrets. Never reuse these.
log "installing $RELEASE in namespace $NAMESPACE…"
helm upgrade --install "$RELEASE" "$CHART_DIR" \
  -n "$NAMESPACE" --create-namespace \
  -f "$CHART_DIR/values-development.yaml" \
  --set-string 'secret.data.MSSQL_CONNECTION_STRING=Server=mssql\,1433;Database=vizshift;User Id=sa;Password=Smoke!Pass1;Encrypt=false;' \
  --set-string secret.data.SESSION_SECRET="smoke-session-secret-must-be-32-chars-long" \
  --set-string secret.data.SHARED_GATE_PASSWORD="smoke-gate-pw-please" \
  "${HELM_STORAGE_ARGS[@]}" \
  --wait --timeout "$TIMEOUT" \
  || { log "FAIL: helm install"; exit 1; }

# ---- 2. wait for Ready -------------------------------------------------
log "waiting for web + worker pods to reach Ready…"
kubectl -n "$NAMESPACE" rollout status \
  deploy/${RELEASE}-web --timeout "$TIMEOUT" || { log "FAIL: web never Ready"; exit 2; }
kubectl -n "$NAMESPACE" rollout status \
  deploy/${RELEASE}-worker --timeout "$TIMEOUT" || { log "FAIL: worker never Ready"; exit 2; }

# ---- 3. rendered/installed posture -------------------------------------
WEB_POD="$(kubectl -n "$NAMESPACE" get pod -l "app.kubernetes.io/instance=$RELEASE,app.kubernetes.io/component=web" -o jsonpath='{.items[0].metadata.name}')"
WORKER_POD="$(kubectl -n "$NAMESPACE" get pod -l "app.kubernetes.io/instance=$RELEASE,app.kubernetes.io/component=worker" -o jsonpath='{.items[0].metadata.name}')"
test -n "$WEB_POD" && test -n "$WORKER_POD" || { log "FAIL: expected web and worker pods"; exit 2; }
PROFILE="$(kubectl -n "$NAMESPACE" get configmap "${RELEASE}-config" -o jsonpath='{.data.DEPLOYMENT_PROFILE}')"
test "$PROFILE" = development || { log "FAIL: installed profile is '$PROFILE', expected development"; exit 3; }
WEB_IMAGE="$(kubectl -n "$NAMESPACE" get deploy "${RELEASE}-web" -o jsonpath='{.spec.template.spec.containers[0].image}')"
WORKER_IMAGE="$(kubectl -n "$NAMESPACE" get deploy "${RELEASE}-worker" -o jsonpath='{.spec.template.spec.containers[0].image}')"
test "$WEB_IMAGE" = "$WORKER_IMAGE" || { log "FAIL: web/worker image mismatch"; exit 3; }
CLAIM="$(kubectl -n "$NAMESPACE" get deploy "${RELEASE}-web" -o jsonpath='{.spec.template.spec.volumes[?(@.name=="storage")].persistentVolumeClaim.claimName}')"
test -n "$CLAIM" || { log "FAIL: web has no persistent storage claim"; exit 3; }
test "$(kubectl -n "$NAMESPACE" get deploy "${RELEASE}-worker" -o jsonpath='{.spec.template.spec.volumes[?(@.name=="storage")].persistentVolumeClaim.claimName}')" = "$CLAIM" \
  || { log "FAIL: web and worker do not mount the same claim"; exit 3; }
test "$(kubectl -n "$NAMESPACE" get pvc "$CLAIM" -o jsonpath='{.status.phase}')" = Bound \
  || { log "FAIL: PVC $CLAIM is not Bound"; exit 3; }
log "installed development profile uses image $WEB_IMAGE and PVC $CLAIM"

# ---- 4. health probe ---------------------------------------------------
log "probing /api/health via port-forward…"
kubectl -n "$NAMESPACE" port-forward svc/${RELEASE}-web 18080:5000 >/dev/null 2>&1 &
PF_PID=$!
sleep 3
# /api/health returns `{"status":"ok"|"degraded","checks":{…}}` — match
# on the actual schema, not the earlier (incorrect) `"ok":true` literal.
HEALTH_BODY="$(curl -fsS http://localhost:18080/api/health || true)"
if ! echo "$HEALTH_BODY" | grep -q '"status":"ok"'; then
  log "FAIL: /api/health did not report status=ok — body: $HEALTH_BODY"
  exit 3
fi
log "health probe OK"

# ---- 5. worker queue sanity --------------------------------------------
# A full conversion-loop smoke would need `tsx` (devDep, NOT in the prod
# `npm ci --omit=dev` image) plus a writable scratch dir, neither of
# which is available inside the hardened web pod. Earlier rev tried to
# `kubectl exec … npx tsx scripts/load-test-queue.ts` — surfaced as
# release-blocking by Task #80 code review. The smoke script therefore
# stops at "rollout + health probe + worker /metrics scrape" and leaves
# the full conversion smoke to `scripts/dr-exercise.sh` (which runs
# the load test FROM the operator host, where tsx is available).
log "scraping worker /metrics for queue-depth gauge…"
kubectl -n "$NAMESPACE" port-forward svc/${RELEASE}-worker 18081:5000 >/dev/null 2>&1 &
WPF_PID=$!
sleep 3
if ! curl -fsS http://localhost:18081/metrics | grep -q '^vizshift_pbix_postprocess_queue_depth'; then
  log "FAIL: worker /metrics missing queue-depth gauge (HPA would never scale)"
  exit 3
fi
log "worker /metrics OK"

# ---- 6. PVC restart durability -----------------------------------------
MARKER="helm-smoke-${RELEASE}"
MOUNT_PATH="$(kubectl -n "$NAMESPACE" get configmap "${RELEASE}-config" -o jsonpath='{.data.LOCAL_STORAGE_DIR}')"
kubectl -n "$NAMESPACE" exec "$WEB_POD" -- sh -c 'printf "%s\n" "$1" > "$2/.helm-smoke-marker"' sh "$MARKER" "$MOUNT_PATH" \
  || { log "FAIL: could not write marker to local storage"; exit 3; }
kubectl -n "$NAMESPACE" delete pod "$WEB_POD" --wait=true \
  || { log "FAIL: could not delete web pod"; exit 3; }
kubectl -n "$NAMESPACE" wait --for=condition=Ready pod \
  -l "app.kubernetes.io/instance=$RELEASE,app.kubernetes.io/component=web" --timeout "$TIMEOUT" \
  || { log "FAIL: replacement web pod never Ready"; exit 2; }
NEW_WEB_POD="$(kubectl -n "$NAMESPACE" get pod -l "app.kubernetes.io/instance=$RELEASE,app.kubernetes.io/component=web" -o jsonpath='{.items[0].metadata.name}')"
test "$NEW_WEB_POD" != "$WEB_POD" || { log "FAIL: web pod was not replaced"; exit 3; }
FOUND_MARKER="$(kubectl -n "$NAMESPACE" exec "$NEW_WEB_POD" -- cat "$MOUNT_PATH/.helm-smoke-marker")" \
  || { log "FAIL: marker missing after web restart"; exit 3; }
test "$FOUND_MARKER" = "$MARKER" || { log "FAIL: persisted marker content changed"; exit 3; }
log "PVC marker survived web pod replacement"

log "PASS — release $RELEASE in namespace $NAMESPACE is healthy"
