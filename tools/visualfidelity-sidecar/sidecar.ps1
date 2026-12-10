<#
.SYNOPSIS
  VizShift visual-fidelity render sidecar (Task #62).

.DESCRIPTION
  Polls /api/visual-fidelity/jobs/claim, downloads the generated PBIX
  for each claimed job, drives Power BI Desktop (or pbi-tools) to
  export each page as a PNG, POSTs each PNG to the page endpoint
  (which runs the diff against the matching Qlik baseline and
  records the per-page result), then POSTs the terminal status to
  /result.

  Best-effort throughout: any render or upload failure for a single
  page is captured into the per-page row as `render_failed` and the
  overall job still terminates with `partial`. Only catastrophic
  sidecar failures (PBIX download dies, no pages produced at all,
  Power BI Desktop crash) terminate the outer job as
  `sidecar_error` / `render_failed`.

.PARAMETER ServiceUrl
  Base URL of the VizShift API (e.g. https://vizshift.example.com).

.PARAMETER ServiceToken
  Bearer token. Must be at least 32 chars and match the server's
  VISUAL_FIDELITY_SERVICE_TOKEN env var exactly.

.PARAMETER WorkerId
  Stable identifier for this sidecar instance (e.g. "render01"). Used
  for ownership guards on every state-changing call.

.PARAMETER PowerBiDesktopPath
  Full path to PBIDesktop.exe. Defaults to a typical install path.

.PARAMETER PollIntervalSeconds
  Sleep between polls when the queue is empty. Default 5.

.PARAMETER WorkDir
  Scratch directory for downloaded PBIX + exported PNGs. Default
  $env:TEMP\vizshift-vf.
#>

[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)] [string] $ServiceUrl,
  # Task #79: ServiceToken is OPTIONAL. Falls back to
  # Credential Manager target `VizShift:VisualFidelityServiceToken`.
  [string] $ServiceToken,
  [Parameter(Mandatory=$true)] [string] $WorkerId,
  [string] $PowerBiDesktopPath = "C:\Program Files\Microsoft Power BI Desktop\bin\PBIDesktop.exe",
  [int]    $PollIntervalSeconds = 5,
  [string] $WorkDir = (Join-Path $env:TEMP "vizshift-vf")
)

if (-not $ServiceToken) {
  if (-not (Get-Module -ListAvailable -Name CredentialManager)) {
    throw "ServiceToken not provided and CredentialManager module unavailable. Either pass -ServiceToken or install the module (see docs/sidecar-airgapped.md)."
  }
  Import-Module CredentialManager
  $cred = Get-StoredCredential -Target "VizShift:VisualFidelityServiceToken"
  if (-not $cred) {
    throw "No credential found at 'VizShift:VisualFidelityServiceToken'. Run rotate-token.ps1 first."
  }
  $ServiceToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($cred.Password))
}
if ($ServiceToken.Length -lt 32) {
  throw "ServiceToken must be at least 32 chars."
}
if (-not (Test-Path $WorkDir)) { New-Item -ItemType Directory -Path $WorkDir | Out-Null }

$headers = @{ "Authorization" = "Bearer $ServiceToken" }

function Invoke-Claim {
  $body = @{ workerId = $WorkerId } | ConvertTo-Json
  return Invoke-RestMethod -Method Post -Uri "$ServiceUrl/api/visual-fidelity/jobs/claim" `
    -Headers $headers -ContentType "application/json" -Body $body
}

function Download-Pbix {
  param([string] $FidelityId, [string] $OutputPath)
  $body = @{ workerId = $WorkerId } | ConvertTo-Json
  Invoke-WebRequest -Method Post -Uri "$ServiceUrl/api/visual-fidelity/jobs/$FidelityId/pbix" `
    -Headers $headers -ContentType "application/json" -Body $body -OutFile $OutputPath | Out-Null
}

function Render-PbixPages {
  param([string] $PbixPath, [string] $OutDir)
  # Drives Power BI Desktop with the operator's existing automation.
  # Two supported strategies (operators pick one in their NSSM args):
  #
  #   1) PBIDesktop.exe -ExportPNG <pbix> -Output <outdir>   (custom build)
  #   2) pbi-tools export-page --pbix <pbix> --out <outdir>  (community tool)
  #
  # The shipped default invokes pbi-tools because it's the only
  # publicly available headless render path. Operators with a custom
  # PBIDesktop build can replace this function.
  if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
  $proc = Start-Process -FilePath "pbi-tools" `
    -ArgumentList @("export-pages", "--pbix", $PbixPath, "--out", $OutDir) `
    -Wait -PassThru -NoNewWindow
  if ($proc.ExitCode -ne 0) {
    throw "pbi-tools export-pages failed (exit $($proc.ExitCode))"
  }
  return Get-ChildItem -Path $OutDir -Filter "*.png" | Sort-Object Name
}

function Upload-Page {
  param(
    [string] $FidelityId,
    [string] $PageName,
    [string] $PngPath,
    [string] $MatchedSheetId
  )
  $uri = "$ServiceUrl/api/visual-fidelity/jobs/$FidelityId/page" `
       + "?workerId=$([uri]::EscapeDataString($WorkerId))" `
       + "&pageName=$([uri]::EscapeDataString($PageName))"
  if ($MatchedSheetId) {
    $uri += "&matchedSheetId=$([uri]::EscapeDataString($MatchedSheetId))"
  }
  return Invoke-RestMethod -Method Post -Uri $uri -Headers $headers `
    -ContentType "application/octet-stream" -InFile $PngPath
}

function Report-PageFailure {
  param(
    [string] $FidelityId,
    [string] $PageName,
    [string] $FailureMessage
  )
  $uri = "$ServiceUrl/api/visual-fidelity/jobs/$FidelityId/page" `
       + "?workerId=$([uri]::EscapeDataString($WorkerId))" `
       + "&pageName=$([uri]::EscapeDataString($PageName))" `
       + "&failed=1"
  if ($FailureMessage) {
    $trimmed = $FailureMessage
    if ($trimmed.Length -gt 1900) { $trimmed = $trimmed.Substring(0, 1900) }
    $uri += "&failureMessage=$([uri]::EscapeDataString($trimmed))"
  }
  try {
    return Invoke-RestMethod -Method Post -Uri $uri -Headers $headers `
      -ContentType "application/octet-stream" -Body ([byte[]]@())
  } catch {
    Write-Warning "report-page-failure failed for $PageName : $($_.Exception.Message)"
  }
}

function Send-Terminal {
  param(
    [string] $FidelityId,
    [string] $Status,
    [string] $ErrorMsg,
    [string] $RenderLog
  )
  $payload = @{
    workerId    = $WorkerId
    status      = $Status
    errorMessage = $ErrorMsg
    renderLog   = $RenderLog
  } | ConvertTo-Json -Depth 4
  return Invoke-RestMethod -Method Post `
    -Uri "$ServiceUrl/api/visual-fidelity/jobs/$FidelityId/result" `
    -Headers $headers -ContentType "application/json" -Body $payload
}

Write-Host "[$WorkerId] visual-fidelity sidecar starting; polling every ${PollIntervalSeconds}s"

while ($true) {
  try {
    $resp = Invoke-Claim
    if (-not $resp.claimed) { Start-Sleep -Seconds $PollIntervalSeconds; continue }
    $fid = $resp.job.id
    $convId = $resp.job.jobId
    $outName = $resp.job.outputFileName
    Write-Host "[$WorkerId] claimed fidelity job $fid (conv $convId)"

    $jobDir = Join-Path $WorkDir $fid
    if (Test-Path $jobDir) { Remove-Item -Recurse -Force $jobDir }
    New-Item -ItemType Directory -Path $jobDir | Out-Null
    $pbixPath = Join-Path $jobDir $outName

    $renderLog = New-Object System.Text.StringBuilder
    $terminal  = "passed"
    $err       = $null

    try {
      Download-Pbix -FidelityId $fid -OutputPath $pbixPath
      [void]$renderLog.AppendLine("Downloaded PBIX: $pbixPath")

      $pngOut = Join-Path $jobDir "pages"
      $pngs = Render-PbixPages -PbixPath $pbixPath -OutDir $pngOut
      [void]$renderLog.AppendLine("Rendered $($pngs.Count) pages")

      if ($pngs.Count -eq 0) {
        $terminal = "render_failed"
        $err = "no pages rendered"
      } else {
        $reviewCount = 0
        foreach ($png in $pngs) {
          $pageName = [System.IO.Path]::GetFileNameWithoutExtension($png.Name)
          try {
            $page = Upload-Page -FidelityId $fid -PageName $pageName `
                                -PngPath $png.FullName -MatchedSheetId $null
            [void]$renderLog.AppendLine("$pageName -> $($page.page.diffStatus) (combined=$($page.page.combinedScore))")
            if ($page.page.requiresReview) { $reviewCount++ }
          } catch {
            $msg = $_.Exception.Message
            [void]$renderLog.AppendLine("$pageName upload failed: $msg")
            # Persist a per-page render_failed row so the analyst
            # report doesn't silently drop this page.
            Report-PageFailure -FidelityId $fid -PageName $pageName -FailureMessage $msg | Out-Null
            $reviewCount++
          }
        }
        if ($reviewCount -gt 0) { $terminal = "partial" }
      }
    } catch {
      $terminal = "sidecar_error"
      $err = $_.Exception.Message
      [void]$renderLog.AppendLine("Fatal: $err")
    }

    Send-Terminal -FidelityId $fid -Status $terminal -ErrorMsg $err `
                  -RenderLog ($renderLog.ToString()) | Out-Null
    Write-Host "[$WorkerId] fidelity $fid -> $terminal"
  } catch {
    Write-Warning "[$WorkerId] poll loop error: $($_.Exception.Message)"
    Start-Sleep -Seconds ([Math]::Max($PollIntervalSeconds, 10))
  }
}
