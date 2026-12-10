# VizShift Helm chart

OpenShift / AKS-on-Azure-Stack-HCI Helm chart for the VizShift Qlik → Power BI
migration platform. Closes assessment gaps **G5** (HA topology) and **G12**
(documented RPO/RTO + DR runbook).

## Choose an explicit installation profile

`values.yaml` is a knob reference, not an install posture, and intentionally
fails to render by itself. Every install must select exactly one profile:

- `values-development.yaml`: **non-production only**. One web pod and one
  worker, no HPA/PDB/ServiceMonitor/NetworkPolicy, a chart-managed Secret, and
  a retained `ReadWriteOnce` PVC mounted by both pods.
- `values-prod-ha.yaml`: production guardrails. ESO-only secrets, S3 by
  default, NetworkPolicy/monitoring/HA enabled, and an immutable image digest.

Production must always layer `values-prod-ha.yaml` last.

## What's in the box

| Component | Default replicas | Scales on |
|---|---|---|
| `vizshift-web` | 2 (HPA 2–10) | CPU + req/sec |
| `vizshift-worker` | 4 (HPA 4–24) | `vizshift_pbix_postprocess_queue_depth` per replica |

Plus: ServiceAccount, ConfigMap, ExternalSecret (or chart-managed Secret),
ServiceMonitor, NetworkPolicy (default-deny + egress allowlist), PDBs on
every Deployment, optional Ingress on the web tier.

## Install

```bash
# Development/pilot — NON-PRODUCTION; inject secrets without committing them
helm install vizshift ./deploy/helm/vizshift \
  -n vizshift --create-namespace \
  -f ./deploy/helm/vizshift/values-development.yaml \
  --set-string secret.data.MSSQL_CONNECTION_STRING="$MSSQL_CONNECTION_STRING" \
  --set-string secret.data.SESSION_SECRET="$SESSION_SECRET" \
  --set-string secret.data.SHARED_GATE_PASSWORD="$SHARED_GATE_PASSWORD"

# Departmental tier (~200 analysts) — production-HA overlay
helm install vizshift ./deploy/helm/vizshift \
  -n vizshift --create-namespace \
  -f ./deploy/helm/vizshift/values-dept.yaml \
  -f ./deploy/helm/vizshift/values-prod-ha.yaml \
  --set-string image.digest="sha256:$IMAGE_SHA256" \
  --set-string config.S3_BUCKET="$S3_BUCKET" \
  --set upload.mode=server_mediated

# Enterprise tier (~1000 analysts) — full enterprise rollout
helm install vizshift ./deploy/helm/vizshift \
  -n vizshift --create-namespace \
  -f ./deploy/helm/vizshift/values-enterprise.yaml \
  -f ./deploy/helm/vizshift/values-prod-ha.yaml \
  --set-string image.digest="sha256:$IMAGE_SHA256" \
  --set-string config.S3_BUCKET="$S3_BUCKET" \
  --set upload.mode=server_mediated
```

Before production install, provision the S3 bucket and ensure the configured
Vault path contains `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, and
`S3_SECRET_ACCESS_KEY`. The bucket name is non-secret configuration. For
`presigned_put_with_sse_kms`, also set `upload.s3SseKmsKeyId` and enforce the
matching SSE-KMS bucket policy. The chart rejects missing/malformed digests,
unsupported drivers, missing bucket/upload choices, and unsafe local storage.

All profiles require the configured application database to exist and be
reachable from web and worker pods; this chart does not deploy SQL Server or
create the database. The lifecycle CI creates a disposable SQL Server and
database, while operator installs must provide their own.

Production local storage is an exceptional option: enable persistence, use a
`ReadWriteMany` claim, and set
`persistence.localStorageRiskAcknowledgement` exactly as below. These are
always required because web and worker are independently scheduled pods, even
when each tier has only one replica:

> I understand local storage requires a shared RWX volume and accept the operational risk.

Use `persistence.existingClaim` for an operator-provisioned claim. Otherwise
the chart creates a PVC using `storageClass`, `accessMode`, and `size`. It is
annotated `helm.sh/resource-policy: keep` by default.

## Custom metrics — wiring the worker HPA

The worker HPA scales on `vizshift_pbix_postprocess_queue_depth` (Prometheus
gauge from `server/metrics.ts`). Out of the box k8s HPA only knows about CPU
and memory, so you need [Prometheus Adapter] to bridge.

[Prometheus Adapter]: https://github.com/kubernetes-sigs/prometheus-adapter

Add this rule to your Prometheus Adapter `ConfigMap`:

```yaml
externalRules:
  - seriesQuery: 'vizshift_pbix_postprocess_queue_depth{namespace!="",service!=""}'
    resources:
      overrides:
        namespace: { resource: namespace }
        service:   { resource: service }
    name:
      matches: "^vizshift_pbix_postprocess_queue_depth$"
      as:      "vizshift_pbix_postprocess_queue_depth"
    metricsQuery: 'avg(vizshift_pbix_postprocess_queue_depth{<<.LabelMatchers>>}) by (<<.GroupBy>>)'
```

Verify the metric is reachable:

```bash
kubectl get --raw \
  "/apis/external.metrics.k8s.io/v1beta1/namespaces/vizshift/vizshift_pbix_postprocess_queue_depth?labelSelector=service=vizshift-worker"
```

The web HPA's optional `targetRequestsPerSecond` metric uses the same
mechanism — add this rule for `http_requests_per_second`:

```yaml
rules:
  - seriesQuery: 'http_requests_total{namespace!="",pod!=""}'
    resources:
      overrides:
        namespace: { resource: namespace }
        pod:       { resource: pod }
    name:
      matches: "^http_requests_total$"
      as:      "http_requests_per_second"
    metricsQuery: 'sum(rate(http_requests_total{<<.LabelMatchers>>}[2m])) by (<<.GroupBy>>)'
```

## External-Secrets-Operator wiring

```yaml
# ClusterSecretStore (one-time, namespace=external-secrets)
apiVersion: external-secrets.io/v1beta1
kind: ClusterSecretStore
metadata:
  name: vault-backend
spec:
  provider:
    vault:
      server: "https://vault.example.internal:8200"
      path: secret
      version: v2
      auth:
        appRole:
          path: approle
          roleId: <vault-role-id>
          secretRef:
            name: vault-approle-secret
            namespace: external-secrets
            key: secret-id
```

Then per-secret `ExternalSecret` objects are auto-rendered by this chart —
the keys come from `values.externalSecrets.keys`.

## NetworkPolicy egress allowlist

Default-deny applies to **every** pod in the release, then explicit allow
rules whitelist:

- Cluster DNS (10.96.0.10:53)
- MSSQL (configurable CIDR:1433)
- OpenAI / LLM gateway (configurable CIDR:443) — **operators MUST tighten this**
- KEK provider — Azure Key Vault / Thales CipherTrust (configurable CIDR:443)
- S3 / object storage (configurable CIDR:443)
- Windows sidecar VMs (configurable CIDR:8443)
- **Only when Fabric features are configured** (registry `fabric_warehouse`
  probes, Task #418; data movement, Task #469): Entra ID
  `login.microsoftonline.com:443`, Fabric API `api.fabric.microsoft.com:443`,
  and the workspace TDS endpoint `*.datawarehouse.fabric.microsoft.com:1433`

**Vault is deliberately NOT on this list.** Per threat_model G12, app pods
consume the materialized k8s Secret only; External-Secrets-Operator runs in
its own namespace with its own Vault AppRole and is the sole Vault consumer.

Ingress allowed:

- Web pods: HTTP from the ingress-controller namespace + /metrics from the
  monitoring namespace.
- Worker pods: /metrics from the monitoring namespace ONLY (required so
  Prometheus Adapter can read `vizshift_pbix_postprocess_queue_depth` for
  the worker HPA — without it, scaling collapses to minReplicas).

Override via `networkPolicy.egress.<name>.cidrs` in your values file.

## Uninstall

```bash
helm uninstall vizshift -n vizshift
# Chart-created PVCs are retained by default; remove explicitly if intended:
kubectl -n vizshift delete pvc -l app.kubernetes.io/instance=vizshift
```

Chart-managed development Secrets are deleted with the release. ESO-managed
secret lifecycle follows the `ExternalSecret` target policy.

## Smoke test

```bash
bash scripts/helm-smoke.sh vizshift vizshift
```

This installs the explicit `values-development.yaml` posture,
waits for readiness, verifies profile/image/PVC mounts, then probes
`/api/health`, scrapes the worker
`/metrics` endpoint to verify the `vizshift_pbix_postprocess_queue_depth`
gauge, and proves a local-storage marker survives web pod replacement.
The full happy-path
conversion smoke is run from the operator host by
`scripts/load-test-queue.ts` with N=5.
