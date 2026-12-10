<#
.SYNOPSIS
  VizShift PBIX postprocess sidecar (Task #61).

.DESCRIPTION
  Polls the VizShift server for pending postprocess jobs, downloads
  each generated PBIX, opens it with Tabular Editor 2 (free CLI),
  validates measures compile, and reports the terminal status back.

  Designed to run as a Windows Service (use NSSM or sc.exe to wrap)
  on a host that has Power BI Desktop + Tabular Editor 2 installed.

.PARAMETER ServerUrl
  Base URL of the VizShift server, e.g. https://vizshift.internal.
  Required.

.PARAMETER ServiceToken
  Service-token issued by VizShift admin (matches the server's
  $env:POSTPROCESS_SERVICE_TOKEN). Must be at least 32 chars.
  Required.

.PARAMETER WorkerId
  Stable identifier for this sidecar instance. Recommend
  "$env:COMPUTERNAME-postprocess". Required.

.PARAMETER TabularEditorPath
  Full path to TabularEditor.exe. Default:
  "C:\Program Files (x86)\Tabular Editor\TabularEditor.exe".

.PARAMETER WorkDir
  Scratch directory for downloaded + validated PBIX files. Default:
  "$env:ProgramData\VizShift\postprocess".

.PARAMETER PollSeconds
  Idle poll cadence. Default: 10 seconds.

.PARAMETER TestSourceConnectionString
  REQUIRED unless -SkipRefresh is set. ADO-style connection string
  for the test source the model should refresh against (typically a
  read-only AD service account on a sanitized test database). The
  sidecar refuses to start without this so a `passed` result always
  means the PBIX both compiled AND refreshed cleanly.

.PARAMETER SkipRefresh
  Opt-out switch for installs that intentionally don't refresh
  (e.g. air-gapped deploys with no test source). Sidecar will
  startup without -TestSourceConnectionString but every result will
  carry `refreshSkipped: true` in details so analysts know `passed`
  means compile-only.

.PARAMETER UploadValidatedPbix
  When set, after a `passed` run the sidecar uploads the validated
  PBIX bytes back to VizShift via the validated-pbix endpoint so
  analysts can download the post-refresh artifact. Default: $true.

.EXAMPLE
  # Default — refresh enabled (test source required).
  .\sidecar.ps1 `
    -ServerUrl https://vizshift.internal `
    -ServiceToken $env:POSTPROCESS_SERVICE_TOKEN `
    -WorkerId "$env:COMPUTERNAME-postprocess" `
    -TestSourceConnectionString $env:TEST_SOURCE_CONN

.EXAMPLE
  # Air-gapped — opt out of refresh validation. `passed` will mean
  # compile-only and every result will carry refreshSkipped=true.
  .\sidecar.ps1 `
    -ServerUrl https://vizshift.internal `
    -ServiceToken $env:POSTPROCESS_SERVICE_TOKEN `
    -WorkerId "$env:COMPUTERNAME-postprocess" `
    -SkipRefresh
#>

[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)] [string] $ServerUrl,
  # Task #79: ServiceToken is now OPTIONAL. If not supplied, the
  # sidecar reads it from Windows Credential Manager (target name
  # `VizShift:PostprocessServiceToken`, set via rotate-token.ps1).
  # This keeps the token off NSSM AppParameters and out of process
  # listings.
  [string] $ServiceToken,
  [Parameter(Mandatory=$true)] [string] $WorkerId,
  [string] $TabularEditorPath = "C:\Program Files (x86)\Tabular Editor\TabularEditor.exe",
  [string] $WorkDir = (Join-Path $env:ProgramData "VizShift\postprocess"),
  [int]    $PollSeconds = 10,
  [string] $TestSourceConnectionString = "",
  [switch] $SkipRefresh,
  [bool]   $UploadValidatedPbix = $true
)

# Refresh-by-default. Without test creds OR an explicit -SkipRefresh
# the sidecar refuses to start so an operator never accidentally
# ships a `passed` row that didn't actually refresh.
if (-not $SkipRefresh -and [string]::IsNullOrWhiteSpace($TestSourceConnectionString)) {
  throw "Postprocess sidecar requires -TestSourceConnectionString (or pass -SkipRefresh to opt out of refresh validation)."
}
$RefreshEnabled = -not $SkipRefresh

$ErrorActionPreference = "Stop"
if (-not $ServiceToken) {
  # Task #79 — fall back to Windows Credential Manager.
  if (-not (Get-Module -ListAvailable -Name CredentialManager)) {
    throw "ServiceToken not provided and CredentialManager module unavailable. Either pass -ServiceToken or install the module (see docs/sidecar-airgapped.md)."
  }
  Import-Module CredentialManager
  $cred = Get-StoredCredential -Target "VizShift:PostprocessServiceToken"
  if (-not $cred) {
    throw "No credential found at 'VizShift:PostprocessServiceToken'. Run rotate-token.ps1 first."
  }
  $ServiceToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($cred.Password))
}
if ($ServiceToken.Length -lt 32) {
  throw "ServiceToken must be at least 32 chars (got $($ServiceToken.Length))."
}
if (-not (Test-Path $TabularEditorPath)) {
  throw "TabularEditor.exe not found at: $TabularEditorPath"
}
if (-not (Test-Path $WorkDir)) {
  New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null
}

$Headers = @{
  "Authorization"   = "Bearer $ServiceToken"
  "X-Requested-With"= "XMLHttpRequest"
  "Content-Type"    = "application/json"
}

function Write-Log([string]$msg) {
  Write-Host ("[{0:o}] {1}" -f (Get-Date), $msg)
}

function Invoke-PostprocessApi {
  param(
    [string]$Path,
    [object]$Body,
    [string]$OutFile
  )
  $url = "$ServerUrl$Path"
  $bodyJson = if ($Body) { $Body | ConvertTo-Json -Depth 8 -Compress } else { "{}" }
  if ($OutFile) {
    Invoke-WebRequest -Uri $url -Method Post -Headers $Headers -Body $bodyJson -OutFile $OutFile -UseBasicParsing
    return
  }
  return Invoke-RestMethod -Uri $url -Method Post -Headers $Headers -Body $bodyJson
}

function Test-PbixWithTabularEditor {
  param([string]$PbixPath)
  # Tabular Editor 2 CLI: load the PBIX, run a no-op script which
  # forces full model load + measure parse, exit non-zero on any
  # compile error. -V = verbose so we get the failed-measure list
  # in stdout for the analyst log.
  $args = @(
    "`"$PbixPath`"",
    "-S", "`"// no-op compile check`"",
    "-V"
  )
  $stdout = & $TabularEditorPath @args 2>&1
  $code = $LASTEXITCODE
  $joined = ($stdout -join "`n")
  # Categorize the failure mode. TE typically prints "Could not
  # load file" / "is not a valid Power BI file" when Desktop refuses
  # to open the PBIX at all, and "Compile error in measure ..." when
  # the file opened but a measure won't compile. Distinguishing the
  # two lets the conversion report show the right status badge.
  $category = "ok"
  if ($code -ne 0) {
    if ($joined -match "(?i)(could not load|is not a valid|cannot open|file not found|invalid power bi)") {
      $category = "desktop_open_failed"
    } else {
      $category = "measure_compile_failed"
    }
  }
  return [PSCustomObject]@{
    ExitCode = $code
    Output   = $joined
    Category = $category
  }
}

function Invoke-PbixRefresh {
  param([string]$PbixPath, [string]$ConnectionString)
  # Tabular Editor 2 advanced script: rebind the model to the
  # supplied test connection and call Model.RequestRefresh /
  # Model.SaveChanges to force a refresh through the Analysis
  # Services bits Power BI Desktop ships with. Refresh exceptions
  # bubble up as a non-zero exit code from TE.
  $cs = $ConnectionString.Replace('"', '""')
  $script = @"
foreach (var ds in Model.DataSources.OfType<ProviderDataSource>()) {
  ds.ConnectionString = "$cs";
}
Model.RequestRefresh(RefreshType.Full);
Model.SaveChanges();
"@
  $scriptPath = Join-Path $WorkDir ("refresh_{0}.cs" -f ([guid]::NewGuid().ToString("N")))
  Set-Content -Path $scriptPath -Value $script -Encoding UTF8
  try {
    $args = @("`"$PbixPath`"", "-S", "`"$scriptPath`"", "-V")
    $stdout = & $TabularEditorPath @args 2>&1
    return [PSCustomObject]@{
      ExitCode = $LASTEXITCODE
      Output   = ($stdout -join "`n")
    }
  }
  finally {
    if (Test-Path $scriptPath) { Remove-Item $scriptPath -Force -ErrorAction SilentlyContinue }
  }
}

function Get-FirstErrorLine([string]$Output) {
  # Promote the first concrete error line out of TE stdout/stderr so
  # the report card surfaces a meaningful one-liner without forcing
  # the analyst to open the full log dialog. Heuristic: first line
  # matching error/exception/cannot/failed (case-insensitive),
  # trimmed and capped at 500 chars to fit nvarchar(8000).
  if ([string]::IsNullOrWhiteSpace($Output)) { return $null }
  foreach ($raw in $Output -split "`r?`n") {
    $line = $raw.Trim()
    if ($line.Length -eq 0) { continue }
    if ($line -match '(?i)\b(error|exception|cannot|failed|invalid|missing)\b') {
      if ($line.Length -gt 500) { $line = $line.Substring(0, 500) + '...' }
      return $line
    }
  }
  return $null
}

function Send-ValidatedPbix {
  param([string]$JobId, [string]$PbixPath)
  $url = "$ServerUrl/api/postprocess/jobs/$JobId/validated-pbix?workerId=$([uri]::EscapeDataString($WorkerId))"
  $headers = @{
    "Authorization"    = "Bearer $ServiceToken"
    "X-Requested-With" = "XMLHttpRequest"
  }
  Invoke-WebRequest -Uri $url -Method Post -Headers $headers `
    -InFile $PbixPath -ContentType "application/octet-stream" -UseBasicParsing | Out-Null
}

function Process-Job {
  param([object]$Job)

  $startedAt = Get-Date
  $pbixPath = Join-Path $WorkDir ("{0}_{1}" -f $Job.id, $Job.outputFileName)
  $log = New-Object System.Text.StringBuilder

  try {
    Write-Log "Job $($Job.id): downloading PBIX → $pbixPath"
    Invoke-PostprocessApi `
      -Path "/api/postprocess/jobs/$($Job.id)/pbix" `
      -Body @{ workerId = $WorkerId } `
      -OutFile $pbixPath
    [void]$log.AppendLine("Downloaded PBIX: $pbixPath")

    Write-Log "Job $($Job.id): validating measures with Tabular Editor"
    $check = Test-PbixWithTabularEditor -PbixPath $pbixPath
    [void]$log.AppendLine("[compile] exit=$($check.ExitCode) category=$($check.Category)")
    [void]$log.AppendLine($check.Output)

    if ($check.Category -ne "ok") {
      Write-Log "Job $($Job.id): $($check.Category) (TE exit=$($check.ExitCode))"
      # Promote the first concrete error line out of the TE output
      # into `errorMessage` so the report card shows a meaningful
      # one-liner without the analyst opening the full log dialog.
      $firstErr = Get-FirstErrorLine -Output $check.Output
      if (-not $firstErr) { $firstErr = "TabularEditor exit=$($check.ExitCode)" }
      Invoke-PostprocessApi -Path "/api/postprocess/jobs/$($Job.id)/result" -Body @{
        workerId       = $WorkerId
        status         = $check.Category
        errorMessage   = "$firstErr (TE exit=$($check.ExitCode); see log for full output)"
        postprocessLog = $log.ToString().Substring(0, [Math]::Min(60000, $log.Length))
        details        = @{ tabularEditorExit = $check.ExitCode; phase = "compile" }
      } | Out-Null
      return
    }

    if ($RefreshEnabled) {
      Write-Log "Job $($Job.id): refreshing against test source"
      $refresh = Invoke-PbixRefresh -PbixPath $pbixPath -ConnectionString $TestSourceConnectionString
      [void]$log.AppendLine("[refresh] exit=$($refresh.ExitCode)")
      [void]$log.AppendLine($refresh.Output)
      if ($refresh.ExitCode -ne 0) {
        Write-Log "Job $($Job.id): refresh_failed (TE exit=$($refresh.ExitCode))"
        $firstRefreshErr = Get-FirstErrorLine -Output $refresh.Output
        if (-not $firstRefreshErr) { $firstRefreshErr = "Refresh failed (TE exit=$($refresh.ExitCode))" }
        Invoke-PostprocessApi -Path "/api/postprocess/jobs/$($Job.id)/result" -Body @{
          workerId       = $WorkerId
          status         = "refresh_failed"
          errorMessage   = "$firstRefreshErr (TE exit=$($refresh.ExitCode); see log for full output)"
          postprocessLog = $log.ToString().Substring(0, [Math]::Min(60000, $log.Length))
          details        = @{ tabularEditorExit = $refresh.ExitCode; phase = "refresh" }
        } | Out-Null
        return
      }
    }

    # Upload the validated PBIX bytes back so analysts can download
    # the post-refresh artifact from the conversion report. Failure
    # to upload is non-fatal — we still report `passed` because the
    # PBIX itself opened + (optionally) refreshed cleanly. The
    # missing artifact will surface as `validatedPbixPath: null` on
    # the postprocess record.
    # Track actual upload outcome (not just config flag) so the
    # `details.validatedUploaded` field on the persisted result row
    # accurately reflects whether the validated PBIX is downloadable.
    $uploadAttempted = [bool]$UploadValidatedPbix
    $uploadSucceeded = $false
    if ($UploadValidatedPbix) {
      try {
        Send-ValidatedPbix -JobId $Job.id -PbixPath $pbixPath
        [void]$log.AppendLine("[upload] validated PBIX uploaded")
        $uploadSucceeded = $true
      } catch {
        $upErr = $_.Exception.Message
        Write-Log "Job $($Job.id): validated-pbix upload failed - $upErr"
        [void]$log.AppendLine("[upload] FAILED: $upErr")
      }
    }

    $duration = ((Get-Date) - $startedAt).TotalMilliseconds
    [void]$log.AppendLine("Total: $([int]$duration) ms")
    Invoke-PostprocessApi -Path "/api/postprocess/jobs/$($Job.id)/result" -Body @{
      workerId       = $WorkerId
      status         = "passed"
      postprocessLog = $log.ToString().Substring(0, [Math]::Min(60000, $log.Length))
      details        = @{
        durationMs        = [int]$duration
        refreshEnabled    = [bool]$RefreshEnabled
        refreshSkipped    = -not $RefreshEnabled
        validatedUploadAttempted = $uploadAttempted
        validatedUploaded = $uploadSucceeded
      }
    } | Out-Null
    Write-Log "Job $($Job.id): passed"
  }
  catch {
    $errMsg = $_.Exception.Message
    Write-Log "Job $($Job.id): error - $errMsg"
    [void]$log.AppendLine("ERROR: $errMsg")
    try {
      Invoke-PostprocessApi -Path "/api/postprocess/jobs/$($Job.id)/result" -Body @{
        workerId       = $WorkerId
        status         = "sidecar_error"
        errorMessage   = $errMsg
        postprocessLog = $log.ToString().Substring(0, [Math]::Min(60000, $log.Length))
      } | Out-Null
    } catch {
      Write-Log "Job $($Job.id): result POST also failed - $($_.Exception.Message)"
    }
  }
  finally {
    if (Test-Path $pbixPath) { Remove-Item $pbixPath -Force -ErrorAction SilentlyContinue }
  }
}

Write-Log "VizShift postprocess sidecar starting"
Write-Log "  Server : $ServerUrl"
Write-Log "  Worker : $WorkerId"
Write-Log "  Editor : $TabularEditorPath"
Write-Log "  WorkDir: $WorkDir"

while ($true) {
  try {
    $resp = Invoke-PostprocessApi -Path "/api/postprocess/jobs/claim" -Body @{ workerId = $WorkerId }
    if ($resp.claimed) {
      Process-Job -Job $resp.job
      continue   # pull next immediately
    }
  }
  catch {
    Write-Log "Poll error: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds $PollSeconds
}
