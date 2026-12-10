<#
  Task #79 — gold image stage 03: Power BI Desktop, Tabular
  Editor 2, pbi-tools.

  Power BI Desktop ships two installers in the gold image (current
  + previous) so a tenant pinned to last month's release can still
  use the same VM for compatibility validation.
#>
$ErrorActionPreference = "Stop"
$src = "C:\installers"
Write-Host "[03-pbi-tools] starting"

# Power BI Desktop (current). Silent install: -s -q.
if (-not (Test-Path "C:\Program Files\Microsoft Power BI Desktop\bin\PBIDesktop.exe")) {
  Start-Process "$src\PBIDesktopSetup_x64.exe" `
    -ArgumentList "-s -q -norestart ACCEPT_EULA=1" -Wait
}

# Power BI Desktop (previous, side-by-side under \prev).
if (Test-Path "$src\PBIDesktopSetup_x64_prev.exe") {
  Start-Process "$src\PBIDesktopSetup_x64_prev.exe" `
    -ArgumentList "-s -q -norestart ACCEPT_EULA=1 INSTALLDIR=`"C:\Program Files\Microsoft Power BI Desktop_prev`"" -Wait
}

# Tabular Editor 2 (CLI).
$tePath = "C:\Program Files (x86)\Tabular Editor"
if (-not (Test-Path "$tePath\TabularEditor.exe")) {
  Expand-Archive -Force -Path "$src\TabularEditor.zip" -DestinationPath $tePath
}

# pbi-tools.
$pbiToolsPath = "C:\Program Files\pbi-tools"
if (-not (Test-Path "$pbiToolsPath\pbi-tools.exe")) {
  Expand-Archive -Force -Path "$src\pbi-tools.zip" -DestinationPath $pbiToolsPath
  # Add to system PATH so the sidecar scripts can invoke it without
  # a hardcoded path.
  $env:PATH = "$pbiToolsPath;$env:PATH"
  [Environment]::SetEnvironmentVariable("PATH",
    "$([Environment]::GetEnvironmentVariable('PATH','Machine'));$pbiToolsPath", "Machine")
}

Write-Host "[03-pbi-tools] done"
