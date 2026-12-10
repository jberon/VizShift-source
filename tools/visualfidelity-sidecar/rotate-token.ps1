<#
.SYNOPSIS
  Rotate the VizShift visual-fidelity render sidecar service token.

.DESCRIPTION
  Task #79. Companion to tools/postprocess-sidecar/rotate-token.ps1.
  Same operational model: token is held in Windows Credential Manager
  (target name `VizShift:VisualFidelityServiceToken`), the running
  service is optionally restarted, and an audit event is written to
  the local Application log for log-shipper pickup.

  Two-step server-side rotation:
    1. (server)  Set new VISUAL_FIDELITY_SERVICE_TOKEN, restart VizShift app.
    2. (sidecars) Run this script on every render host, restart service.
  Schedule inside a brief maintenance window; the 1-second sidecar
  polling loop means the queue resumes draining within seconds.

.PARAMETER NewToken
  ≥32-char token. Required.

.PARAMETER ServiceName
  Default: VizShiftVisualFidelity.

.PARAMETER NoRestart
  Update credential only.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)] [string] $NewToken,
  [string] $ServiceName = "VizShiftVisualFidelity",
  [switch] $NoRestart
)

$ErrorActionPreference = "Stop"

if ($NewToken.Length -lt 32) {
  Write-Error "Token must be at least 32 characters."
  exit 2
}

if (-not (Get-Module -ListAvailable -Name CredentialManager)) {
  Write-Error "CredentialManager module not found. See docs/sidecar-airgapped.md for offline install."
  exit 3
}
Import-Module CredentialManager

$target = "VizShift:VisualFidelityServiceToken"
$secure = ConvertTo-SecureString -String $NewToken -AsPlainText -Force
New-StoredCredential -Target $target -UserName "vizshift" -SecurePassword $secure -Persist LocalMachine | Out-Null
Write-Host "[$(Get-Date -Format o)] rotated credential '$target' on $env:COMPUTERNAME"

if (-not $NoRestart) {
  Write-Host "[$(Get-Date -Format o)] restarting service '$ServiceName'…"
  Restart-Service -Name $ServiceName
  Start-Sleep -Seconds 3
  $svc = Get-Service -Name $ServiceName
  Write-Host "[$(Get-Date -Format o)] service status: $($svc.Status)"
}

Write-EventLog -LogName Application -Source "VizShiftSidecar" `
  -EventId 7902 -EntryType Information `
  -Message "Visual-fidelity service token rotated on $env:COMPUTERNAME by $env:USERNAME" `
  -ErrorAction SilentlyContinue
