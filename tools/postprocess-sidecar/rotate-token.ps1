<#
.SYNOPSIS
  Rotate the VizShift PBIX postprocess sidecar service token.

.DESCRIPTION
  Task #79. Updates the token stored in Windows Credential Manager
  (under the target name `VizShift:PostprocessServiceToken`),
  optionally restarts the NSSM service so the running process picks
  up the new token, and emits an audit-trail line operators can ship
  to the central log target.

  Tokens are NEVER stored in plain files or in the NSSM AppParameters
  string — the sidecar reads them at startup from the credential
  manager via `Get-StoredCredential`. This avoids leaking the token
  via `nssm dump`, Get-WmiObject Win32_Service, or process lists.

  This script does NOT update the SERVER side. Two-step rotation:
    1. (server)  Set the new POSTPROCESS_SERVICE_TOKEN env var, restart VizShift app.
    2. (sidecars) Run this script with the new token, restart VizShift service.
  The server accepts ONLY the env value; rotate-token.ps1 must be
  invoked on every sidecar host before the cluster is fully
  rotated. To minimize the rejection window, schedule the rotation
  inside a brief maintenance window: stop NSSM services, swap the
  server env, restart the server, run this script across all sidecar
  hosts in parallel, restart services. The 1-second polling loop on
  the sidecars means the queue resumes draining within seconds.

.PARAMETER NewToken
  The new ≥32-char service token. Required. Will not be echoed.

.PARAMETER ServiceName
  NSSM service name to restart. Default: VizShiftPostprocess.

.PARAMETER NoRestart
  If set, only updates Credential Manager — does not restart the
  service. Use during a maintenance window where the operator
  controls the restart cadence.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)] [string] $NewToken,
  [string] $ServiceName = "VizShiftPostprocess",
  [switch] $NoRestart
)

$ErrorActionPreference = "Stop"

if ($NewToken.Length -lt 32) {
  Write-Error "Token must be at least 32 characters."
  exit 2
}

# CredentialManager module ships with PowerShellGet on Win10/Server2019+.
# If it's missing on an air-gapped host, install offline first:
#   Save-Module CredentialManager -Path \\fileshare\modules
#   Copy to $env:ProgramFiles\WindowsPowerShell\Modules
if (-not (Get-Module -ListAvailable -Name CredentialManager)) {
  Write-Error "CredentialManager module not found. See docs/sidecar-airgapped.md for offline install."
  exit 3
}
Import-Module CredentialManager

$target = "VizShift:PostprocessServiceToken"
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

# Audit line — pick this up via winlogbeat / nxlog and ship to the
# central audit target so security can prove rotation cadence.
Write-EventLog -LogName Application -Source "VizShiftSidecar" `
  -EventId 7901 -EntryType Information `
  -Message "PBIX postprocess service token rotated on $env:COMPUTERNAME by $env:USERNAME" `
  -ErrorAction SilentlyContinue
