# Sidecar VM image — Packer template

> Task #79. Builds a hardened Windows Server 2022 image with everything
> needed to run the VizShift PBIX postprocess + visual-fidelity render
> sidecars. Outputs both VHDX (Hyper-V) and qcow2 (KVM/Proxmox) so
> A mixed virtualization estate can consume the same gold
> image.

## Build prerequisites

On the build host (Linux or Windows):

- Packer ≥ 1.10 (`packer version`).
- The `windows-update` Packer plugin: `packer plugins install github.com/rgl/windows-update`.
- A Windows Server 2022 evaluation ISO mirrored to `iso/windows_server_2022.iso`
  (set `WIN_SERVER_2022_ISO_URL` in `vars.pkrvars.hcl` for an internal
  mirror — do NOT pull from Microsoft on every build).
- For air-gapped builds: also mirror the offline installers under
  `installers/` (Power BI Desktop msi, Tabular Editor 2 zip, pbi-tools,
  PowerShell 7 msi, NSSM zip, .NET 6 runtime, CredentialManager
  PowerShell module).

## Build

```bash
packer init template.pkr.hcl
packer validate -var-file=vars.pkrvars.hcl template.pkr.hcl
packer build -var-file=vars.pkrvars.hcl template.pkr.hcl
```

Outputs land in `output-vhdx/` and `output-qcow2/`. The image is
sysprep-generalized; first-boot specialize takes ~3 minutes on
modern hypervisors.

## What the image contains

| Component | Purpose | Source |
|-----------|---------|--------|
| Windows Server 2022 Standard, latest CU | Base OS | Mirror ISO |
| PowerShell 7.4 | Sidecar runtime | `installers/PowerShell-7.4.msi` |
| .NET 6 runtime | Tabular Editor + pbi-tools dep | `installers/dotnet-runtime-6.msi` |
| Power BI Desktop (current + prev) | Postprocess validation + render | `installers/PBIDesktopSetup_x64_*.exe` |
| Tabular Editor 2 (CLI) | Measure compile + refresh check | `installers/TabularEditor.zip` |
| pbi-tools | Headless export-pages for VF sidecar | `installers/pbi-tools.zip` |
| NSSM 2.24 | Wrap PowerShell scripts as Windows services | `installers/nssm.zip` |
| CredentialManager 2.0 | Token-at-rest provider for both sidecars | `installers/CredentialManager.zip` |
| winlogbeat 8.x | Ship Application log → central syslog | `installers/winlogbeat.msi` |
| Sidecar scripts | Both polling sidecars + rotate-token | Copied from `tools/` |

## Logging

`provisioners/configure-winlogbeat.ps1` configures winlogbeat to ship
the `Application` log channel + the sidecar `C:\ProgramData\VizShift\*\sidecar.log`
files to the syslog target defined in `vars.pkrvars.hcl`
(`SYSLOG_HOST` / `SYSLOG_PORT`). Override at deploy time by editing
`C:\ProgramData\winlogbeat\winlogbeat.yml` and restarting the service.

## Hardening profile

`provisioners/harden.ps1` applies:

- CIS-aligned firewall (default deny inbound; allow only 5985 WinRM
  on the management VLAN, 5044 winlogbeat outbound, and 443 to the
  VizShift API host).
- LSA Protection on (RunAsPPL).
- AppLocker default deny in audit mode (operators flip to enforce
  after their first cycle of inventory).
- Disable: SMBv1, RDP UDP, NTLMv1, LLMNR, mDNS.
- Local password policy: 14 char minimum, 90-day max age, 24
  history.
- Auto-update: Windows Update enabled, automatic install of security
  patches at 04:00 nightly, reboot deferred to maintenance window.

## Token bootstrap on first boot

The image ships with NO service tokens baked in. After provisioning
a new VM from the gold image, the operator runs:

```powershell
& "C:\Program Files\VizShift\postprocess\rotate-token.ps1"    -NewToken <token from secret store>
& "C:\Program Files\VizShift\visualfidelity\rotate-token.ps1" -NewToken <token from secret store>
```

This stores the tokens in Credential Manager (per the rotate-token
runbook in `tools/postprocess-sidecar/rotate-token.ps1`). Only then
should the operator `Start-Service VizShiftPostprocess` /
`Start-Service VizShiftVisualFidelity`.
