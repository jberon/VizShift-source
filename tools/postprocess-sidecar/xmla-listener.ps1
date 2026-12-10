<#
.SYNOPSIS
  VizShift on-prem XMLA HTTP listener (Task #128).

.DESCRIPTION
  Lightweight HTTP listener that accepts the same request shape as the
  Power BI `/v1.0/myorg/.../executeQueries` endpoint
  (`{ queries: [{ query: "EVALUATE ..." }] }`) and proxies the DAX query
  to a local Analysis Services tabular instance via SSAS AMO/ADOMD.
  Designed for installations that publish their PBIX to a paginated AS
  workspace or an on-prem SSAS Tabular server rather than Power BI
  Service.

  Bind this URL into the VizShift admin UI at /admin/measure-fidelity
  as the XMLA endpoint; the bearer token field on that page becomes the
  shared secret this listener checks against $env:XMLA_LISTENER_TOKEN.

.PARAMETER ListenPrefix
  HttpListener prefix (must end with /). Default
  http://+:8443/xmla/. Use `netsh http add urlacl` to grant the service
  account access to the prefix on first install.

.PARAMETER AsConnectionString
  ADO.NET connection string for the AS Tabular instance, e.g.
  "Provider=MSOLAP;Data Source=localhost\TABULAR;Catalog=PBIX_MODEL;".

.PARAMETER ServiceToken
  Shared secret expected in the `Authorization: Bearer <token>` header.
  Required.

.NOTES
  This is a deliberately small endpoint — its only contract is:
    - POST /xmla/executeQueries
    - Authorization: Bearer <ServiceToken>
    - Body: { "queries": [{ "query": "EVALUATE ..." }], "datasetId": "..." }
    - 200 OK: { "results": [{ "tables": [{ "rows": [{ "[Value]": ... }] }] }] }

  The same response shape is what xmlaMeasureEvaluator.ts expects from
  any provider (Power BI cloud, Fabric XMLA proxy, or this listener).

  Production hardening (TLS, mTLS, audit, logging) is left to the
  Windows host: typically front this with the same nginx that fronts the
  postprocess sidecar.
#>
[CmdletBinding()]
param(
  [string]$ListenPrefix = "http://+:8443/xmla/",
  [Parameter(Mandatory=$true)][string]$AsConnectionString,
  [Parameter(Mandatory=$true)][string]$ServiceToken
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName "Microsoft.AnalysisServices.AdomdClient"

function Invoke-Dax {
  param([string]$Query)
  $conn = New-Object Microsoft.AnalysisServices.AdomdClient.AdomdConnection $AsConnectionString
  $conn.Open()
  try {
    $cmd = $conn.CreateCommand()
    $cmd.CommandText = $Query
    $reader = $cmd.ExecuteReader()
    $rows = New-Object System.Collections.Generic.List[hashtable]
    while ($reader.Read()) {
      $row = @{}
      for ($i = 0; $i -lt $reader.FieldCount; $i++) {
        $row[$reader.GetName($i)] = $reader.GetValue($i)
      }
      $rows.Add($row)
    }
    return $rows
  } finally {
    $conn.Close()
  }
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($ListenPrefix)
$listener.Start()
Write-Host "[xmla-listener] listening on $ListenPrefix"

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  try {
    $auth = $ctx.Request.Headers["Authorization"]
    if (-not $auth -or $auth -ne "Bearer $ServiceToken") {
      $ctx.Response.StatusCode = 401
      $ctx.Response.Close()
      continue
    }
    if ($ctx.Request.HttpMethod -ne "POST") {
      $ctx.Response.StatusCode = 405
      $ctx.Response.Close()
      continue
    }
    $reader = New-Object System.IO.StreamReader($ctx.Request.InputStream)
    $bodyJson = $reader.ReadToEnd()
    $body = $bodyJson | ConvertFrom-Json
    $query = $body.queries[0].query
    $rows = Invoke-Dax -Query $query
    $payload = @{
      results = @(
        @{
          tables = @(
            @{ rows = $rows }
          )
        }
      )
    } | ConvertTo-Json -Depth 8
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
    $ctx.Response.ContentType = "application/json"
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $ctx.Response.StatusCode = 200
  } catch {
    $err = @{ error = @{ message = $_.Exception.Message } } | ConvertTo-Json
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($err)
    $ctx.Response.ContentType = "application/json"
    $ctx.Response.StatusCode = 500
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  } finally {
    $ctx.Response.Close()
  }
}
