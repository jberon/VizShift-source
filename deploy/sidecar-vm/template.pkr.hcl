// VizShift Windows sidecar gold image (Task #79).
// Produces both VHDX (Hyper-V) and qcow2 (KVM/Proxmox).

packer {
  required_version = ">= 1.10.0"
  required_plugins {
    hyperv = {
      version = ">= 1.1.4"
      source  = "github.com/hashicorp/hyperv"
    }
    qemu = {
      version = ">= 1.1.0"
      source  = "github.com/hashicorp/qemu"
    }
  }
}

variable "iso_url"        { type = string }
variable "iso_checksum"   { type = string }
variable "winrm_password" { type = string sensitive = true }
variable "syslog_host"    { type = string default = "logs.internal" }
variable "syslog_port"    { type = number default = 5044 }
variable "image_version"  { type = string default = "1.0.0" }
// Task #79 — local mirror containing the binary artifacts staged
// onto the VM at C:\installers (PowerShell-7.4.msi, dotnet-runtime-6.msi,
// nssm.zip, CredentialManager.zip, PBIDesktopSetup_x64.exe,
// TabularEditor.zip, pbi-tools.zip, winlogbeat.msi). See
// deploy/sidecar-vm/README.md for the full mirror inventory + SHA-256
// manifest. For air-gapped builds this directory is the DTA hand-off
// payload.
variable "installer_mirror" {
  type        = string
  description = "Local path containing all installer binaries (mirrored from upstream)"
}

// Files attached as a virtual FLOPPY (drive A:) on first boot.
// Floppy is required because autounattend.xml's FirstLogonCommands
// invokes `a:\bootstrap-winrm.cmd` — the legacy A:\ path resolves
// to the attached floppy, not a virtual CD. autounattend.xml is
// rendered through HCL2's templatefile() so the WinRM password is
// substituted at build time (no shipped placeholders).
locals {
  floppy_files = ["./bootstrap-winrm.cmd"]
  floppy_content = {
    "autounattend.xml" = templatefile("${path.root}/autounattend.xml", {
      winrm_password = var.winrm_password
    })
  }
}

source "hyperv-iso" "windows_2022" {
  iso_url          = var.iso_url
  iso_checksum     = var.iso_checksum
  cpus             = 4
  memory           = 8192
  disk_size        = 81920          // 80 GB — Power BI Desktop is fat
  generation       = 2
  switch_name      = "Default Switch"
  enable_secure_boot = true
  secure_boot_template = "MicrosoftWindows"
  floppy_files     = local.floppy_files
  floppy_content   = local.floppy_content
  communicator     = "winrm"
  winrm_username   = "Administrator"
  winrm_password   = var.winrm_password
  winrm_use_ssl    = true
  winrm_insecure   = true
  winrm_timeout    = "4h"
  shutdown_command = "shutdown /s /t 10 /f /d p:4:1 /c \"Packer shutdown\""
  output_directory = "output-vhdx"
}

source "qemu" "windows_2022" {
  iso_url          = var.iso_url
  iso_checksum     = var.iso_checksum
  cpus             = 4
  memory           = 8192
  disk_size        = "80G"
  format           = "qcow2"
  accelerator      = "kvm"
  floppy_files     = local.floppy_files
  floppy_content   = local.floppy_content
  communicator     = "winrm"
  winrm_username   = "Administrator"
  winrm_password   = var.winrm_password
  winrm_timeout    = "4h"
  shutdown_command = "shutdown /s /t 10 /f /d p:4:1 /c \"Packer shutdown\""
  output_directory = "output-qcow2"
}

build {
  name = "vizshift-sidecar-${var.image_version}"
  sources = [
    "source.hyperv-iso.windows_2022",
    "source.qemu.windows_2022",
  ]

  // 1. Base bring-up + Windows Update + remove crapware.
  provisioner "powershell" {
    script = "provisioners/01-bootstrap.ps1"
  }

  // 1b. Stage installer mirror at C:\installers BEFORE the runtime
  // and pbi-tools provisioners look for it. The mirror directory is
  // assembled from the upstream vendors per the README + SHA-256
  // manifest; for air-gapped builds it's the DTA hand-off payload.
  provisioner "powershell" {
    inline = [
      "New-Item -ItemType Directory -Force -Path C:\\installers | Out-Null",
    ]
  }
  provisioner "file" {
    source      = "${var.installer_mirror}/"
    destination = "C:/installers/"
  }

  // 2. Install runtimes (PS7, .NET 6, NSSM, CredentialManager).
  provisioner "powershell" {
    script = "provisioners/02-runtimes.ps1"
  }

  // 3. Install Power BI Desktop + Tabular Editor 2 + pbi-tools.
  provisioner "powershell" {
    script = "provisioners/03-pbi-tools.ps1"
  }

  // 4. Copy sidecar scripts and register NSSM services (stopped).
  provisioner "file" {
    source      = "../../tools/postprocess-sidecar/"
    destination = "C:/Program Files/VizShift/postprocess/"
  }
  provisioner "file" {
    source      = "../../tools/visualfidelity-sidecar/"
    destination = "C:/Program Files/VizShift/visualfidelity/"
  }
  provisioner "powershell" {
    script = "provisioners/04-register-services.ps1"
  }

  // 5. Hardening (firewall, LSA, AppLocker audit, SMBv1 off, ...).
  provisioner "powershell" {
    script = "provisioners/05-harden.ps1"
  }

  // 6. winlogbeat.
  provisioner "powershell" {
    script = "provisioners/06-winlogbeat.ps1"
    environment_vars = [
      "SYSLOG_HOST=${var.syslog_host}",
      "SYSLOG_PORT=${var.syslog_port}",
    ]
  }

  // 7. Sysprep generalize for golden image.
  provisioner "powershell" {
    script = "provisioners/99-sysprep.ps1"
  }
}
