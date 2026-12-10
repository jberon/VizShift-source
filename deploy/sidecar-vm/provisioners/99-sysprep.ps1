<#
  Task #79 — gold image final stage: sysprep generalize.

  Strips machine-specific identifiers (SID, hostname, MAC-based
  network profile) so the resulting VHDX/qcow2 can be deployed
  multiple times. First boot runs Specialize → OOBE; the unattend.xml
  baked at this point sets:
    - Administrator local account (random password from Packer var)
    - Auto-logon disabled
    - WinRM HTTPS enabled
    - Hostname auto-derived from VM name
#>
$ErrorActionPreference = "Stop"
Write-Host "[99-sysprep] starting generalize — VM will shut down"

# Clean Packer artifacts so they don't ship in the image.
Remove-Item -Recurse -Force "C:\installers" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$env:TEMP\*" -ErrorAction SilentlyContinue

# Run sysprep with a generic unattend that re-runs OOBE on first boot.
$unattend = "C:\Windows\Panther\unattend.xml"
if (-not (Test-Path $unattend)) {
  # Minimal unattend so first-boot doesn't hang on regional setup.
  @"
<?xml version="1.0" encoding="utf-8"?>
<unattend xmlns="urn:schemas-microsoft-com:unattend">
  <settings pass="oobeSystem">
    <component name="Microsoft-Windows-Shell-Setup" processorArchitecture="amd64"
               publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">
      <OOBE>
        <HideEULAPage>true</HideEULAPage>
        <HideOEMRegistrationScreen>true</HideOEMRegistrationScreen>
        <HideOnlineAccountScreens>true</HideOnlineAccountScreens>
        <HideWirelessSetupInOOBE>true</HideWirelessSetupInOOBE>
        <ProtectYourPC>3</ProtectYourPC>
      </OOBE>
      <TimeZone>UTC</TimeZone>
    </component>
  </settings>
</unattend>
"@ | Set-Content -Path $unattend -Encoding UTF8
}

& "C:\Windows\System32\Sysprep\sysprep.exe" `
  /generalize /oobe /shutdown /quiet /unattend:$unattend
