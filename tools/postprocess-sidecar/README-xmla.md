# XMLA HTTP listener (Task #128)

Companion to `xmla-listener.ps1`. Accepts the same request/response shape
as the Power BI `/v1.0/myorg/.../executeQueries` REST endpoint so
VizShift's `xmlaMeasureEvaluator.ts` can target on-prem SSAS Tabular
deployments without code changes.

## Request contract (what the server posts)

`POST {endpoint}`
```
Authorization: Bearer <ServiceToken>
Content-Type:  application/json
```
```json
{
  "queries":   [{ "query": "EVALUATE ROW(\"Value\", CALCULATE([SalesAmount], KEEPFILTERS(TREATAS(...))))" }],
  "datasetId": "<optional GUID forwarded as-is>"
}
```

## Response contract (what the listener returns)

200 OK:
```json
{ "results": [ { "tables": [ { "rows": [ { "[Value]": 123.45 } ] } ] } ] }
```

The result-parser in `server/services/xmlaMeasureEvaluator.ts` handles
both `[Value]` and `Value` column variants and `BLANK` rows; it also
classifies non-2xx into `auth | http | transport | parse | timeout`.

## Install (Windows host)

```powershell
# 1. Reserve the URL prefix for the service account (one-time).
netsh http add urlacl url=http://+:8443/xmla/ user="DOMAIN\vizshift-svc"

# 2. Run as a service via NSSM.
nssm install VizShiftXmlaListener powershell.exe `
  "-NoProfile -ExecutionPolicy Bypass -File C:\vizshift\xmla-listener.ps1 " + `
  "-AsConnectionString 'Provider=MSOLAP;Data Source=localhost\TABULAR;Catalog=PBIX_MODEL;' " + `
  "-ServiceToken $env:XMLA_LISTENER_TOKEN"
nssm start VizShiftXmlaListener
```

Then in `/admin/measure-fidelity` set:

- **Endpoint URL** → `https://<windows-host>/xmla/executeQueries`
  (front with nginx for TLS termination)
- **Bearer token** → the same value you exported as
  `$env:XMLA_LISTENER_TOKEN`

## Operational notes

- The listener is intentionally minimal: TLS, mTLS, request logging, and
  rate limiting belong on the nginx front-end (re-use the cert + access
  rules already in place for the postprocess sidecar).
- Each request opens a fresh ADOMD connection. For installs running
  thousands of conversions/day, raise the SSAS connection-pool ceiling
  or run multiple listener instances behind the nginx upstream.
- The DAX query is **not parsed or modified** by the listener — the
  server-side identifier-safety guard in `xmlaMeasureEvaluator.ts`
  rejects unsafe identifiers before any HTTP call leaves the VizShift
  process, so the listener's only job is execution.
