<#
  Task #79 — gold image stage 05: CIS-aligned hardening.

  Conservative defaults that work for a hospital Windows tier
  baseline. Operators can layer on additional hardening (LAPS,
  Sysmon, Windows Defender ATP) at deploy time.
#>
$ErrorActionPreference = "Stop"
Write-Host "[05-harden] starting"

# --- Firewall ---
# Default: deny inbound, allow outbound. Then allow only what we need.
Set-NetFirewallProfile -Profile Domain,Private,Public `
  -DefaultInboundAction Block -DefaultOutboundAction Allow `
  -NotifyOnListen False -AllowUnicastResponseToMulticast False
# WinRM 5985 (HTTP) / 5986 (HTTPS) for management.
New-NetFirewallRule -DisplayName "VizShift WinRM HTTPS" `
  -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5986 `
  -ErrorAction SilentlyContinue | Out-Null

# --- LSA Protection (RunAsPPL) ---
New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\Lsa" `
  -Name RunAsPPL -PropertyType DWord -Value 1 -Force | Out-Null

# --- Disable SMBv1, NTLMv1, LLMNR, mDNS ---
Set-SmbServerConfiguration -EnableSMB1Protocol $false -Force
Set-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\Lsa" `
  -Name LmCompatibilityLevel -Value 5 -Type DWord
New-Item -Path "HKLM:\Software\Policies\Microsoft\Windows NT\DNSClient" -Force | Out-Null
Set-ItemProperty -Path "HKLM:\Software\Policies\Microsoft\Windows NT\DNSClient" `
  -Name EnableMulticast -Value 0 -Type DWord

# --- Disable RDP UDP, leave RDP TCP for break-glass via jump host ---
Set-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services" `
  -Name SelectTransport -Value 1 -Type DWord -Force

# --- Password policy via secedit ---
$inf = @"
[System Access]
MinimumPasswordLength = 14
MaximumPasswordAge = 90
PasswordHistorySize = 24
LockoutBadCount = 5
ResetLockoutCount = 30
LockoutDuration = 30
"@
$infPath = "$env:TEMP\vizshift-sec.inf"
Set-Content -Path $infPath -Value $inf -Encoding ASCII
secedit /configure /db "$env:TEMP\vizshift-sec.sdb" /cfg $infPath /quiet
Remove-Item $infPath -ErrorAction SilentlyContinue

# --- AppLocker default-deny in AUDIT mode ---
# Operators graduate to ENFORCE after their first inventory cycle.
$applocker = @"
<AppLockerPolicy Version="1">
  <RuleCollection Type="Exe" EnforcementMode="AuditOnly">
    <FilePathRule Id="921cc481-6e17-4653-8f75-050b80acca20" Name="Allow Programs Files" Description="" UserOrGroupSid="S-1-1-0" Action="Allow">
      <Conditions><FilePathCondition Path="%PROGRAMFILES%\*"/></Conditions>
    </FilePathRule>
    <FilePathRule Id="a61c8b2c-a319-4cd0-9690-d2177cad7b51" Name="Allow Windows" Description="" UserOrGroupSid="S-1-1-0" Action="Allow">
      <Conditions><FilePathCondition Path="%WINDIR%\*"/></Conditions>
    </FilePathRule>
  </RuleCollection>
</AppLockerPolicy>
"@
$alPath = "$env:TEMP\vizshift-applocker.xml"
Set-Content -Path $alPath -Value $applocker -Encoding ASCII
Set-AppLockerPolicy -XmlPolicy $alPath -ErrorAction SilentlyContinue
Remove-Item $alPath -ErrorAction SilentlyContinue

# --- Windows Update — auto-install security patches at 04:00 ---
New-Item -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU" -Force | Out-Null
Set-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU" `
  -Name AUOptions -Value 4 -Type DWord
Set-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU" `
  -Name ScheduledInstallTime -Value 4 -Type DWord

Write-Host "[05-harden] done"
