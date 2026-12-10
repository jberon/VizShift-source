<#
.SYNOPSIS
  Evaluates DAX against the generated PBIX for a conversion job.

.DESCRIPTION
  Exposes POST /measure/ with { jobId, query }. The listener downloads the
  generated PBIX through the worker-owned postprocess API, opens that exact
  artifact in Power BI Desktop, discovers its local Analysis Services port,
  executes the query through ADOMD, and returns { value }. It is intended to
  run beside sidecar.ps1 under the same Windows service account.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$ServerUrl,
  [Parameter(Mandatory=$true)][string]$ServiceToken,
  [Parameter(Mandatory=$true)][string]$WorkerId,
  [string]$ListenPrefix = "https://+:8444/measure/",
  [string]$PowerBiDesktopPath = "$env:ProgramFiles\Microsoft Power BI Desktop\bin\PBIDesktop.exe",
  [string]$WorkDir = "$env:ProgramData\VizShift\measure-evaluator",
  [int]$OpenTimeoutSeconds = 90
)

$ErrorActionPreference = "Stop"
if ($ServiceToken.Length -lt 32) {
  throw "ServiceToken must be at least 32 characters."
}
if (-not $ListenPrefix.StartsWith("https://") -and
    -not $ListenPrefix.StartsWith("http://localhost") -and
    -not $ListenPrefix.StartsWith("http://127.0.0.1")) {
  throw "ListenPrefix must use HTTPS unless it is bound to loopback."
}
Add-Type -AssemblyName "Microsoft.AnalysisServices.AdomdClient"
New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null

function Get-LocalModelPort([datetime]$StartedAt, [int]$DesktopProcessId) {
  $deadline = (Get-Date).AddSeconds($OpenTimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $candidates = @()
    $models = Get-CimInstance Win32_Process -Filter "Name='msmdsrv.exe'" |
      Where-Object {
        $_.CreationDate -ge $StartedAt.AddSeconds(-2) -and
        $_.ParentProcessId -eq $DesktopProcessId
      }
    foreach ($model in $models) {
      if ($model.CommandLine -match '([A-Za-z]:\\[^"]*AnalysisServicesWorkspace[^"]+\\Data)') {
        $portFile = Join-Path $Matches[1] "msmdsrv.port.txt"
        if (Test-Path $portFile) { $candidates += $portFile }
      }
    }
    $candidates = @($candidates | Select-Object -Unique)
    if ($candidates.Count -gt 1) {
      throw "Multiple new Power BI local models were detected; refusing an ambiguous evaluation."
    }
    foreach ($portFile in $candidates) {
      $port = (Get-Content $portFile -Raw).Trim()
      if ($port -match '^\d+$') { return [int]$port }
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Power BI local model did not become ready within $OpenTimeoutSeconds seconds"
}

function Invoke-Query([string]$PbixPath, [string]$Query) {
  $startedAt = Get-Date
  $desktop = Start-Process -FilePath $PowerBiDesktopPath -ArgumentList "`"$PbixPath`"" -PassThru
  try {
    $port = Get-LocalModelPort -StartedAt $startedAt -DesktopProcessId $desktop.Id
    $conn = New-Object Microsoft.AnalysisServices.AdomdClient.AdomdConnection "Data Source=localhost:$port"
    $conn.Open()
    try {
      $cmd = $conn.CreateCommand()
      $cmd.CommandText = $Query
      $reader = $cmd.ExecuteReader()
      if (-not $reader.Read() -or $reader.FieldCount -eq 0 -or $reader.IsDBNull(0)) { return $null }
      return $reader.GetValue(0)
    } finally { $conn.Close() }
  } finally {
    Stop-Process -Id $desktop.Id -Force -ErrorAction SilentlyContinue
  }
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($ListenPrefix)
$listener.Start()
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $pbixPath = $null
  try {
    if ($ctx.Request.HttpMethod -ne "POST") { $ctx.Response.StatusCode = 405; continue }
    if ($ctx.Request.Headers["Authorization"] -ne "Bearer $ServiceToken") {
      $ctx.Response.StatusCode = 401; continue
    }
    $reader = New-Object System.IO.StreamReader($ctx.Request.InputStream)
    $body = ($reader.ReadToEnd() | ConvertFrom-Json)
    if (-not $body.jobId -or -not $body.query) { $ctx.Response.StatusCode = 400; continue }
    $pbixPath = Join-Path $WorkDir ("$($body.jobId).pbix")
    $headers = @{
      Authorization = "Bearer $ServiceToken"
      "X-Requested-With" = "XMLHttpRequest"
      "Content-Type" = "application/json"
    }
    Invoke-WebRequest -Uri "$ServerUrl/api/postprocess/evaluate/$($body.jobId)/pbix" -Method Post `
      -Headers $headers -Body "{}" `
      -OutFile $pbixPath -UseBasicParsing
    $payload = @{ value = (Invoke-Query -PbixPath $pbixPath -Query $body.query) } |
      ConvertTo-Json -Depth 4 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
    $ctx.Response.ContentType = "application/json"
    $ctx.Response.StatusCode = 200
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  } catch {
    $bytes = [Text.Encoding]::UTF8.GetBytes((@{ error=@{ message=$_.Exception.Message } } | ConvertTo-Json -Compress))
    $ctx.Response.StatusCode = 500
    $ctx.Response.ContentType = "application/json"
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  } finally {
    if ($pbixPath -and (Test-Path $pbixPath)) { Remove-Item $pbixPath -Force -ErrorAction SilentlyContinue }
    $ctx.Response.Close()
  }
}