param([Parameter(Mandatory=$true)][string]$Output)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
# Read-only, authenticated retrieval of immutable content-addressed Git objects.
# Neither the mutable retention tag nor an expiring Actions artifact is fetched.
$pin = Get-Content "$PSScriptRoot/upgrade-baseline.json" -Raw | ConvertFrom-Json
if (-not $env:GH_TOKEN) { throw "A repository-scoped read token is required in GH_TOKEN." }
if ($env:GITHUB_ACTIONS -ne "true" -or -not $env:RUNNER_TEMP) { throw "Fetch the upgrade baseline only in a disposable Actions runner." }
$root = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd([char[]]@('\', '/'))
$out = [IO.Path]::GetFullPath($Output)
if (-not $out.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
  throw "Baseline download must stay inside runner temp."
}
$cursor = $out
while ($cursor) {
  if ((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "Reparse points are forbidden in the baseline download path."
  }
  $cursor = Split-Path $cursor -Parent
}
if (Test-Path -LiteralPath $out) { throw "Baseline output already exists; refusing to overwrite." }
if ($pin.archive.kind -ne "private-git-commit" -or $pin.archive.repository -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' -or
    $pin.archive.commit -notmatch '^[a-f0-9]{40}$' -or $pin.archive.tree -notmatch '^[a-f0-9]{40}$') {
  throw "Invalid content-addressed baseline pin."
}
$headers = @{Authorization="Bearer $env:GH_TOKEN";Accept="application/vnd.github+json";"X-GitHub-Api-Version"="2022-11-28"}
$api = "https://api.github.com/repos/$($pin.archive.repository)"
$repository = Invoke-RestMethod $api -Headers $headers
if ($repository.private -ne $true) { throw "Baseline repository is not private; refusing to treat it as access-controlled." }
$commit = Invoke-RestMethod "$api/git/commits/$($pin.archive.commit)" -Headers $headers
if ($commit.sha -ne $pin.archive.commit -or $commit.tree.sha -ne $pin.archive.tree) { throw "Baseline commit/tree identity mismatch." }
$tree = Invoke-RestMethod "$api/git/trees/$($pin.archive.tree)?recursive=1" -Headers $headers
if ($tree.truncated) { throw "Cannot validate a truncated baseline archive tree." }
New-Item $out -ItemType Directory | Out-Null
function Get-Blob([string]$Sha, [string]$Destination) {
  if ($Sha -notmatch '^[a-f0-9]{40}$') { throw "Invalid baseline blob ID." }
  $rawHeaders = $headers.Clone()
  $rawHeaders.Accept = "application/vnd.github.raw+json"
  Invoke-WebRequest "$api/git/blobs/$Sha" -Headers $rawHeaders -OutFile $Destination -MaximumRedirection 0
}
$recordEntry = @($tree.tree | Where-Object { $_.path -eq $pin.archive.manifestPath })
if ($recordEntry.Count -ne 1 -or $recordEntry[0].mode -ne "100644" -or $recordEntry[0].type -ne "blob") { throw "Baseline archive manifest missing from pinned tree." }
$recordPath = Join-Path $out "archive.json"
Get-Blob $recordEntry[0].sha $recordPath
if ((Get-FileHash $recordPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $pin.archive.manifestSha256) { throw "Baseline archive manifest checksum mismatch." }
if ([IO.Path]::GetFileName($pin.baseline.fileName) -ne $pin.baseline.fileName) { throw "Unsafe baseline package name." }
$zipPath = Join-Path $out $pin.baseline.fileName
$stream = [IO.File]::Open($zipPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
  foreach ($part in $pin.archive.parts) {
    $entry = @($tree.tree | Where-Object { $_.path -eq $part.path })
    if ($entry.Count -ne 1 -or $entry[0].sha -ne $part.blobSha -or $entry[0].mode -ne "100644" -or $entry[0].type -ne "blob" -or $entry[0].size -ne $part.sizeBytes) {
      throw "Baseline part does not match its pinned commit tree."
    }
    $partFile = Join-Path $out "download.part"
    Get-Blob $part.blobSha $partFile
    if ((Get-Item $partFile).Length -ne $part.sizeBytes -or (Get-FileHash $partFile -Algorithm SHA256).Hash.ToLowerInvariant() -ne $part.sha256) {
      throw "Baseline part checksum/length mismatch."
    }
    $inputStream = [IO.File]::OpenRead($partFile)
    try { $inputStream.CopyTo($stream) } finally { $inputStream.Dispose() }
    Remove-Item $partFile
  }
} finally { $stream.Dispose() }
if ((Get-Item $zipPath).Length -ne $pin.baseline.sizeBytes -or
    (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $pin.baseline.sha256) {
  throw "Reconstructed baseline ZIP checksum/length mismatch."
}
Write-Host "Retrieved the exact historical baseline from private immutable Git objects; no Actions-artifact dependency."