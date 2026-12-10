<#
  Task #79 — sidecar gold image, stage 01: base bring-up.

  Idempotent. Safe to re-run during iteration.
#>
$ErrorActionPreference = "Stop"
Write-Host "[01-bootstrap] starting"

# Disable ipv6 privacy extensions / windows search indexing — they
# burn IO during a long-running render and we don't need them.
Set-NetIPv6Protocol -RandomizeIdentifiers Disabled -ErrorAction SilentlyContinue
Set-Service -Name WSearch -StartupType Disabled -ErrorAction SilentlyContinue
Stop-Service  -Name WSearch -Force -ErrorAction SilentlyContinue

# Set timezone to UTC — every audit row + every claim_at must be
# wall-clock comparable across the sidecar fleet.
Set-TimeZone -Id "UTC"

# Set high-performance power plan (default is Balanced — pbi-tools
# render times jitter wildly under thermal/freq scaling).
powercfg /setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c

# Disable telemetry-heavy crapware.
Get-AppxPackage -AllUsers Microsoft.XboxApp,Microsoft.YourPhone,Microsoft.MicrosoftSolitaireCollection -ErrorAction SilentlyContinue |
  Remove-AppxPackage -ErrorAction SilentlyContinue

# Create VizShift directory tree so later provisioners can copy in.
New-Item -ItemType Directory -Force -Path `
  "C:\Program Files\VizShift\postprocess", `
  "C:\Program Files\VizShift\visualfidelity", `
  "C:\ProgramData\VizShift\postprocess", `
  "C:\ProgramData\VizShift\visualfidelity" | Out-Null

# Register a single Application-log source for both sidecars +
# rotate-token scripts.
if (-not [System.Diagnostics.EventLog]::SourceExists("VizShiftSidecar")) {
  New-EventLog -LogName Application -Source "VizShiftSidecar"
}

Write-Host "[01-bootstrap] done"
