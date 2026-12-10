<#
  Task #79 — gold image stage 06: winlogbeat.

  Ships:
    - Application channel (sidecar audit events 7901/7902 from rotate-token.ps1)
    - Security channel (auth + AppLocker audit)
    - System channel (service start/stop)
    - File source: C:\ProgramData\VizShift\*\sidecar.log

  Target host/port comes from the Packer-provided env vars.
#>
$ErrorActionPreference = "Stop"
$src = "C:\installers"
$syslogHost = if ($env:SYSLOG_HOST) { $env:SYSLOG_HOST } else { "logs.internal" }
$syslogPort = if ($env:SYSLOG_PORT) { $env:SYSLOG_PORT } else { "5044" }
Write-Host "[06-winlogbeat] starting (target: ${syslogHost}:${syslogPort})"

if (-not (Get-Service winlogbeat -ErrorAction SilentlyContinue)) {
  Start-Process msiexec.exe `
    -ArgumentList "/i `"$src\winlogbeat.msi`" /qn /norestart" -Wait
}

$cfg = @"
winlogbeat.event_logs:
  - name: Application
    processors:
      - drop_event.when.not.equals.winlog.provider_name: 'VizShiftSidecar'
  - name: Security
  - name: System

filebeat.inputs:
  - type: filestream
    id: vizshift-sidecar
    paths:
      - C:\ProgramData\VizShift\postprocess\sidecar.log
      - C:\ProgramData\VizShift\visualfidelity\sidecar.log
      - C:\ProgramData\VizShift\*-stdout.log
      - C:\ProgramData\VizShift\*-stderr.log

output.logstash:
  hosts: ["${syslogHost}:${syslogPort}"]
  ssl.verification_mode: full

processors:
  - add_host_metadata: ~
"@

$cfgPath = "C:\ProgramData\winlogbeat\winlogbeat.yml"
New-Item -ItemType Directory -Force -Path (Split-Path $cfgPath) | Out-Null
Set-Content -Path $cfgPath -Value $cfg -Encoding ASCII

Set-Service -Name winlogbeat -StartupType Automatic
Write-Host "[06-winlogbeat] done — service will start on next boot"
