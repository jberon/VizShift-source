<#
  Task #79 — gold image stage 04: register both sidecars as
  NSSM-wrapped Windows services.

  Services are created in STOPPED state. The operator runs
  rotate-token.ps1 to populate Credential Manager, then manually
  Start-Service. This avoids a service-start failure on the gold
  image (where no token exists yet) marking the image as bad.

  Critically: NEITHER service has the token in AppParameters.
  Both sidecar.ps1 scripts read from Credential Manager when
  -ServiceToken is omitted (Task #79). If you `nssm dump
  VizShiftPostprocess` you'll see only the URL + worker-id.
#>
$ErrorActionPreference = "Stop"
$nssm = "C:\Program Files\nssm\nssm.exe"
Write-Host "[04-register-services] starting"

function Register-VizShiftService {
  param(
    [string]$Name,
    [string]$Script,
    [string[]]$ArgList
  )
  if (Get-Service -Name $Name -ErrorAction SilentlyContinue) {
    & $nssm remove $Name confirm | Out-Null
  }
  & $nssm install $Name "C:\Program Files\PowerShell\7\pwsh.exe" `
    "-NoProfile -NonInteractive -File `"$Script`" $($ArgList -join ' ')"
  & $nssm set $Name Start    SERVICE_DEMAND_START
  & $nssm set $Name AppStdout "C:\ProgramData\VizShift\$Name-stdout.log"
  & $nssm set $Name AppStderr "C:\ProgramData\VizShift\$Name-stderr.log"
  & $nssm set $Name AppRotateFiles 1
  & $nssm set $Name AppRotateBytes 10485760
}

Register-VizShiftService `
  -Name "VizShiftPostprocess" `
  -Script "C:\Program Files\VizShift\postprocess\sidecar.ps1" `
  -ArgList @(
    "-ServerUrl", "https://CHANGE.ME",
    "-WorkerId", "$env:COMPUTERNAME-postprocess"
  )

Register-VizShiftService `
  -Name "VizShiftVisualFidelity" `
  -Script "C:\Program Files\VizShift\visualfidelity\sidecar.ps1" `
  -ArgList @(
    "-ServiceUrl", "https://CHANGE.ME",
    "-WorkerId", "$env:COMPUTERNAME-vf"
  )

Write-Host "[04-register-services] done — services created in STOPPED state"
Write-Host "[04-register-services] operator must:"
Write-Host "  1. Edit ServerUrl/ServiceUrl via 'nssm edit <ServiceName>'"
Write-Host "  2. Run rotate-token.ps1 to populate Credential Manager"
Write-Host "  3. Start-Service VizShift*"
