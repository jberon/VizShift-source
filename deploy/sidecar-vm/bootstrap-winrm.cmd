@echo off
REM Task #79 — first-logon hook from autounattend.xml.
REM Bring WinRM up on HTTPS with a self-signed cert so Packer can
REM connect over winrm_use_ssl=true.

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "Set-ExecutionPolicy Bypass -Scope LocalMachine -Force;" ^
  "winrm quickconfig -q;" ^
  "$cert = New-SelfSignedCertificate -DnsName $env:COMPUTERNAME -CertStoreLocation Cert:\LocalMachine\My;" ^
  "winrm create winrm/config/Listener?Address=*+Transport=HTTPS \"@{Hostname=`\"$env:COMPUTERNAME`\"; CertificateThumbprint=`\"$($cert.Thumbprint)`\"}\";" ^
  "winrm set winrm/config/service/auth '@{Basic=\"true\"}';" ^
  "winrm set winrm/config/service '@{AllowUnencrypted=\"false\"}';" ^
  "New-NetFirewallRule -DisplayName 'WinRM HTTPS' -Direction Inbound -LocalPort 5986 -Protocol TCP -Action Allow"
