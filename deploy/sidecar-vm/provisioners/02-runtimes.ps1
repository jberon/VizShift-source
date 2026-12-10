<#
  Task #79 — gold image stage 02: runtimes (PS7, .NET 6, NSSM,
  CredentialManager).

  Air-gapped builds: place all msi/zip artifacts in C:\installers\
  via a Packer file provisioner before this step runs (or use a
  baked-in mirror path — see deploy/sidecar-vm/README.md).
#>
$ErrorActionPreference = "Stop"
$src = "C:\installers"
Write-Host "[02-runtimes] starting (source: $src)"

# PowerShell 7
if (-not (Test-Path "C:\Program Files\PowerShell\7\pwsh.exe")) {
  Start-Process msiexec.exe `
    -ArgumentList "/i `"$src\PowerShell-7.4.msi`" /qn /norestart" `
    -Wait
}

# .NET 6 desktop runtime (Tabular Editor 2 + pbi-tools dep)
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
  Start-Process msiexec.exe `
    -ArgumentList "/i `"$src\dotnet-runtime-6.msi`" /qn /norestart" `
    -Wait
}

# NSSM (service wrapper)
if (-not (Test-Path "C:\Program Files\nssm\nssm.exe")) {
  Expand-Archive -Force -Path "$src\nssm.zip" -DestinationPath "C:\Program Files\nssm"
}

# CredentialManager PowerShell module — required by both sidecar
# scripts AND rotate-token.ps1 to read tokens from the Windows
# Credential Manager target.
$modPath = "$env:ProgramFiles\WindowsPowerShell\Modules\CredentialManager"
if (-not (Test-Path $modPath)) {
  Expand-Archive -Force -Path "$src\CredentialManager.zip" -DestinationPath $modPath
}

Write-Host "[02-runtimes] done"
