param(
  [string]$Output = "releases/windows",
  [Parameter(Mandatory=$true)][string]$BaselineDirectory
)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
if ($env:OS -ne "Windows_NT") { throw "This is an actual Windows harness; Linux cannot produce passing evidence." }
if ($env:GITHUB_ACTIONS -ne "true" -or -not $env:RUNNER_TEMP) {
  throw "Historical upgrades run only in a disposable Windows Actions runner, never a customer workspace."
}
function Write-Utf8([string]$Path, [string]$Text) { [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false)) }
$out = [IO.Path]::GetFullPath($Output)
$manifestPath = Join-Path $out "manifest.json"
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$manifest.verification = @{status="not_run";platform="win32";completedAt=$null;checks=@();upgrade=$null}
$manifest | Add-Member -NotePropertyName securityAudit -NotePropertyValue $null -Force
Write-Utf8 $manifestPath ($manifest | ConvertTo-Json -Depth 20)
$baselinePin = Get-Content "$PSScriptRoot/upgrade-baseline.json" -Raw | ConvertFrom-Json
$checks = [Collections.Generic.List[string]]::new()
$evidence = @{platform="win32";status="not_run";completedAt=$null;checks=@();error=$null;runtime=$null}
# GitHub's RUNNER_TEMP differs from the Windows account's TEMP. Keep the
# harness and browser's privacy boundary on the same runner-owned root.
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$base = Join-Path $tempRoot ("VizShift smoke " + [guid]::NewGuid())
$first = Join-Path $base "Retained historical package"
$second = Join-Path $base "Replacement package"
$workspace = Join-Path $base "Persistent user data"
$url = "http://127.0.0.1:5000"
$owner = $null
$activePackage = $null
$activeWorkspace = $null
$listener = $null
function Assert($condition, [string]$message) { if (-not $condition) { throw $message } }
function Assert-RunnerPath([string]$path) {
  $full = [IO.Path]::GetFullPath($path)
  Assert ($full.StartsWith($base + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) "Test data escaped this disposable runner directory"
  $cursor = $full
  while ($cursor) {
    if (Test-Path -LiteralPath $cursor) {
      Assert (-not ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) "Reparse points are not allowed in disposable test paths"
    }
    $cursor = Split-Path $cursor -Parent
  }
}
function Launch([string]$package, [string]$data, [string]$expected, [string]$import = "", [bool]$pause = $false) {
  Assert-RunnerPath $package
  Assert-RunnerPath $data
  if ($import) { Assert-RunnerPath $import }
  $result = Join-Path $base ([guid]::NewGuid().ToString() + ".json")
  $arguments = @("--test-workspace", "`"$data`"", "--result", "`"$result`"")
  if ($import) { $arguments += @("--test-import-source", "`"$import`"") }
  if ($pause) { $arguments += "--test-pause-before-server" }
  $p = Start-Process (Join-Path $package "VizShift.exe") -ArgumentList $arguments -PassThru
  $deadline = [DateTime]::UtcNow.AddSeconds(110)
  while (-not (Test-Path $result) -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 300
    if ($p.HasExited -and -not (Test-Path $result)) { throw "Launcher exited without evidence (code $($p.ExitCode))" }
  }
  Assert (Test-Path $result) "Launcher readiness timed out"
  # Wait out the brief write window; JSON is never silently accepted on failure.
  Start-Sleep -Milliseconds 200
  $r = Get-Content $result -Raw | ConvertFrom-Json
  Assert ($r.state -eq $expected) "Expected $expected, got $($r | ConvertTo-Json -Compress -Depth 8)"
  if ($r.state -eq "ready") {
    $script:activePackage = $package
    $script:activeWorkspace = $data
  }
  return @{process=$p;result=$r}
}
function Quit([string]$package, [string]$data, $process, [bool]$verifyWorkerOrder = $true) {
  $null = $process.Handle # Pin the live launcher identity through the ordering assertion.
  # Capture real process handles through the live launcher's parent chain,
  # never a port owner or stale PID file. This checks the packaged worker,
  # without inventing a conversion-complete record or killing any process.
  $servers = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($process.Id)" |
    Where-Object { $_.Name -eq "node.exe" })
  Assert ($servers.Count -eq 1) "Expected exactly one launcher-owned server before Quit"
  $workers = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($servers[0].ProcessId)" |
    Where-Object { $_.Name -eq "node.exe" -and $_.CommandLine -match 'worker\.cjs' })
  Assert ($workers.Count -eq 1) "Expected exactly one server-owned conversion worker before Quit"
  $ownedWorker = [Diagnostics.Process]::GetProcessById([int]$workers[0].ProcessId)
  $null = $ownedWorker.Handle # Pin the identity before shutdown (PID reuse is not proof).
  $q = Start-Process (Join-Path $package "VizShift.exe") -ArgumentList @("--test-workspace", "`"$data`"", "--quit") -PassThru
  Assert ($q.WaitForExit(20000)) "Quit request did not exit"
  Assert ($q.ExitCode -eq 0) "Quit request failed"
  Assert ($process.WaitForExit(25000)) "Owned server/launcher did not stop safely"
  if ($verifyWorkerOrder) {
    Assert ($ownedWorker.HasExited) "Launcher released ownership before its conversion worker exited"
    Assert ($ownedWorker.ExitTime.ToUniversalTime() -le $process.ExitTime.ToUniversalTime()) "Owned worker exited after launcher released ownership"
  } else {
    # The historical package predates the owned-worker ordering check. Still
    # wait on its pinned real worker before inspecting/migrating disposable data.
    Assert ($ownedWorker.WaitForExit(25000)) "Historical worker did not stop; refusing to open its database with another package"
    $evidence.baselineWorkerStoppedBeforeUpgrade = $true
  }
  $ownedWorker.Dispose()
  # Real packaged owned-worker exit only. Deterministic backend tests cover
  # active-drain lifetime; this does not attest a Windows long conversion.
  if ($verifyWorkerOrder -and -not $checks.Contains("ownedWorkerExit")) {
    $checks.Add("ownedWorkerExit")
    $evidence.ownedWorkerExitProof = "Real packaged owned-worker exit: pinned worker and launcher process handles confirm worker ExitTime <= launcher ExitTime. Active-drain lifetime is covered by deterministic backend tests; no Windows active long-conversion claim."
  }
}
function Api([string]$path, [string]$method = "GET", $body = $null) {
  # Match the real browser client; never bypass the application's CSRF check.
  $params = @{Uri=($url+$path);Method=$method;TimeoutSec=60;Headers=@{Origin=$url;"X-Requested-With"="XMLHttpRequest"}}
  if ($null -ne $body) { $params.Body = ($body | ConvertTo-Json -Compress -Depth 10); $params.ContentType="application/json" }
  return Invoke-RestMethod @params
}
function Browser-Proof([string]$package, [string]$phase) {
  $resultPath = Join-Path $out "browser-$phase.json"
  & "$package/runtime/node.exe" "$PSScriptRoot/browser-smoke.mjs" --phase $phase --release-file "$package/app/release.json" --state-file "$base/browser-state.json" --result-file $resultPath --evidence-dir "$out/browser-screenshots" | Write-Host
  Assert ($LASTEXITCODE -eq 0) "Browser $phase proof failed; inspect browser-$phase.json and its screenshot"
  $result = Get-Content $resultPath -Raw | ConvertFrom-Json
  Assert ($result.status -eq "passed" -and $result.phase -eq $phase) "Browser $phase proof did not record a matching pass"
  return $result
}
try {
  Assert ($manifest.schemaVersion -eq 2) "Historical upgrade evidence requires manifest schema 2"
  Assert ($manifest.revision -match '^[0-9a-f]{40}$') "Revision must be the full SHA"
  Assert ([IO.Path]::GetFileName($manifest.fileName) -eq $manifest.fileName) "Unsafe artifact name"
  $zip = Join-Path $out $manifest.fileName
  Assert ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant() -eq $manifest.sha256) "Artifact hash mismatch"
  Assert ((Get-Item $zip).Length -eq $manifest.sizeBytes) "Artifact size mismatch"
  New-Item $base -ItemType Directory | Out-Null
  Write-Utf8 "$base/synthetic-upgrade-run.json" (@{schemaVersion=1;kind="synthetic-windows-upgrade"} | ConvertTo-Json)
  $baselineZip = Join-Path ([IO.Path]::GetFullPath($BaselineDirectory)) $baselinePin.baseline.fileName
  Assert ((Get-Item $baselineZip).Length -eq $baselinePin.baseline.sizeBytes) "Retained baseline size mismatch"
  Assert ((Get-FileHash $baselineZip -Algorithm SHA256).Hash.ToLowerInvariant() -eq $baselinePin.baseline.sha256) "Retained baseline hash mismatch; never substitute or rebuild it"
  Assert ($manifest.revision -ne $baselinePin.baseline.revision -and $manifest.sha256 -ne $baselinePin.baseline.sha256) "Candidate is the same build as the historical baseline"
  Expand-Archive $baselineZip $first
  Expand-Archive $zip $second
  $release = Get-Content "$first/app/release.json" -Raw | ConvertFrom-Json
  Assert ($release.version -eq $baselinePin.baseline.version -and $release.revision -eq $baselinePin.baseline.revision) "Historical embedded release mismatch"
  $candidateRelease = Get-Content "$second/app/release.json" -Raw | ConvertFrom-Json
  Assert ($candidateRelease.version -eq $manifest.version -and $candidateRelease.revision -eq $manifest.revision) "Candidate embedded release mismatch"
  # Audit the actual newer candidate before either package is launched. The
  # immutable historical baseline has its own older dependencies; never rewrite
  # it or attribute the candidate's clean audit to that retained package.
  $actualNode = & "$second/runtime/node.exe" -p "process.version"
  Assert ($LASTEXITCODE -eq 0 -and $actualNode -eq "v$($manifest.nodeVersion)") "Extracted audit runtime mismatch"
  & "$second/runtime/node.exe" "$PSScriptRoot/security-audit.mjs" verify "$second/app" $out $manifest.revision $actualNode
  Assert ($LASTEXITCODE -eq 0) "Private audit evidence does not match extracted candidate dependencies"
  $auditAttestation = Get-Content (Join-Path $out "security-audit.json") -Raw | ConvertFrom-Json
  Assert ($auditAttestation.advisoryInventory.file -eq "dependency-inventory.json") "Advisory inventory file mismatch"
  $inventoryHash = (Get-FileHash (Join-Path $out "dependency-inventory.json") -Algorithm SHA256).Hash.ToLowerInvariant()
  Assert ($inventoryHash -eq $auditAttestation.advisoryInventory.sha256) "Advisory inventory binding mismatch"
  Assert ($auditAttestation.packageLockSha256 -eq (Get-FileHash "$second/app/package-lock.json" -Algorithm SHA256).Hash.ToLowerInvariant()) "Audit lock binding mismatch"
  $evidence.securityAudit = @{
    attestationSha256=(Get-FileHash (Join-Path $out "security-audit.json") -Algorithm SHA256).Hash.ToLowerInvariant()
    packageLockSha256=$auditAttestation.packageLockSha256
    inventorySha256=$inventoryHash
    nodeVersion="v$($manifest.nodeVersion)"
    candidateZipSha256=$manifest.sha256
  }
  $checks.Add("securityAudit")
  & "$second/runtime/node.exe" -e "const {isNewerVersion}=require(process.argv[1]);if(!isNewerVersion(process.argv[2],process.argv[3]))process.exit(1)" "$PSScriptRoot/upgrade-version.cjs" $manifest.version $release.version
  Assert ($LASTEXITCODE -eq 0) "Candidate version must genuinely be newer than the retained baseline"
  $baselineReleaseHash = (Get-FileHash "$first/app/release.json" -Algorithm SHA256).Hash
  $candidateReleaseHash = (Get-FileHash "$second/app/release.json" -Algorithm SHA256).Hash
  $executableChanges = @("app/dist/index.cjs", "app/dist/worker.cjs", "VizShift.exe") | Where-Object {
    (Get-FileHash (Join-Path $first $_) -Algorithm SHA256).Hash -ne (Get-FileHash (Join-Path $second $_) -Algorithm SHA256).Hash
  }
  Assert (@($executableChanges).Count -gt 0) "Only metadata changed; this is not a historical executable upgrade"
  $evidence.upgrade = @{
    schemaVersion=1; status="not_run"; fixtureKind="retained-historical-package"; historicalReleaseTested=$false
    baseline=@{
      version=$release.version;revision=$release.revision;sha256=$baselinePin.baseline.sha256
      sizeBytes=$baselinePin.baseline.sizeBytes;fileName=$baselinePin.baseline.fileName;nodeVersion=$baselinePin.baseline.nodeVersion
      provenance=$baselinePin.provenance
      retention=@{kind=$baselinePin.archive.kind;repository=$baselinePin.archive.repository;commit=$baselinePin.archive.commit;tree=$baselinePin.archive.tree;manifestSha256=$baselinePin.archive.manifestSha256}
    }
    candidate=@{version=$manifest.version;revision=$manifest.revision;sha256=$manifest.sha256;sizeBytes=$manifest.sizeBytes;provenance=$manifest.provenance}
    executableChanges=@($executableChanges)
    workspace=@{disposable=$true;synthetic=$true}
    preservation=$null;schema=$null
    backupRestore=@{
      schemaVersion=1;status="not_run";objectRecovery="separate-baseline-storage-snapshot"
      plain=@{status="not_run"};encrypted=@{status="not_run"}
    }
  }
  $native = & "$second/runtime/node.exe" -e "const D=require(process.argv[1]);const d=new D(':memory:');console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,abi:process.versions.modules,sqlite:d.prepare('select sqlite_version() as v').get().v}));d.close()" "$second/app/node_modules/better-sqlite3"
  Assert ($LASTEXITCODE -eq 0) "Bundled better-sqlite3 ABI load failed"
  $evidence.runtime = $native | ConvertFrom-Json
  Assert ($evidence.runtime.platform -eq "win32" -and $evidence.runtime.arch -eq "x64" -and $evidence.runtime.node -eq "v$($manifest.nodeVersion)") "Runtime mismatch"

  # Port owner is a non-HTTP stranger. Never send termination to it.
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 5000)
  $listener.Start()
  $conflict = Launch $second (Join-Path $base "Conflict data") "error"
  Assert ($conflict.result.status.message -match "Port 5000") "Port conflict must be actionable"
  Assert ($listener.Server.IsBound) "Stranger was stopped"
  Assert ($conflict.process.WaitForExit(5000)) "Conflict launcher failed to exit"
  $listener.Stop(); $listener = $null
  $checks.Add("portConflict")

  # Genuine startup failure from missing compiled entrypoint, not a mock status.
  $failedWorkspace = Join-Path $base "Failed then recovered data"
  Move-Item "$second/app/dist/index.cjs" "$second/app/dist/index.cjs.disabled"
  try {
    $failed = Launch $second $failedWorkspace "error"
    Assert ($failed.result.status.message -match "Server exited") "Startup failure was not surfaced"
    Assert ($failed.process.WaitForExit(5000)) "Failed launcher did not exit"
  } finally { Move-Item "$second/app/dist/index.cjs.disabled" "$second/app/dist/index.cjs" }
  Assert (-not (Test-Path "$failedWorkspace/vizshift.db")) "Missing-entrypoint test unexpectedly initialized DB"
  $recovered = Launch $second $failedWorkspace "ready"; $owner = $recovered.process
  Quit $second $failedWorkspace $owner; $owner = $null
  Assert ((Get-Content "$failedWorkspace/desktop-initialization.json" -Raw | ConvertFrom-Json).state -eq "established") "Successful recovery did not establish workspace"
  # Removing an established test DB must never be treated as a new first launch.
  Move-Item "$failedWorkspace/vizshift.db" "$base/temporarily-preserved.db"
  try {
    $missing = Launch $second $failedWorkspace "error"
    Assert ($missing.result.status.message -match "established workspace database") "Missing established DB was not refused"
    Assert ($missing.process.WaitForExit(5000)) "Missing DB launcher did not exit"
    Assert (-not (Test-Path "$failedWorkspace/vizshift.db")) "Launcher silently replaced the missing DB"
  } finally { Move-Item "$base/temporarily-preserved.db" "$failedWorkspace/vizshift.db" }

  # Real deterministic interruption of the initial launcher after it wrote only
  # its own metadata/log. No server has spawned; terminate ONLY our Process object.
  $partialWorkspace = Join-Path $base "Interrupted partial data"
  $paused = Launch $second $partialWorkspace "startup-paused" "" $true
  Assert ($paused.result.status.launcherPid -eq $paused.process.Id -and $paused.result.serverPid -eq 0) "Interruption seam did not identify our launcher"
  $paused.process.Kill()
  Assert ($paused.process.WaitForExit(5000)) "Interrupted launcher did not exit"
  Assert (-not (Test-Path "$partialWorkspace/vizshift.db")) "Partial initialization unexpectedly created DB"
  $resumed = Launch $second $partialWorkspace "ready"; $owner = $resumed.process
  Quit $second $partialWorkspace $owner; $owner = $null
  Assert (Test-Path "$partialWorkspace/vizshift.db") "Interrupted initialization was not resumable"
  $checks.Add("interruptedLaunch")

  $launch = Launch $first $workspace "ready"
  $owner = $launch.process
  $status = $launch.result.status
  Assert ($status.ready -eq $true -and $status.paths.data -eq $workspace) "Unexpected desktop status"
  Assert ($status.version -eq $release.version -and $status.revision -eq $release.revision) "Actual retained historical release was not running"
  Assert ($status.privacy.localOnly -eq $true) "Not loopback-only"
  $checks.Add("freshLaunch"); $checks.Add("pathsWithSpaces")
  $workerDeadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    $workers = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($launch.result.serverPid)" | Where-Object { $_.CommandLine -match 'dist[\\/]worker\.cjs' })
    if ($workers.Count -eq 1) { break }
    Start-Sleep -Milliseconds 300
  } while ([DateTime]::UtcNow -lt $workerDeadline)
  Assert ($workers.Count -eq 1) "Packaged server did not supervise exactly one real worker"
  $evidence.worker = @{mode="supervised";count=$workers.Count;pid=$workers[0].ProcessId}
  $repeat = Launch $first $workspace "reused"
  Assert ($repeat.result.status.instanceId -eq $status.instanceId) "Second launch did not reuse the verified server"
  Assert ($repeat.process.WaitForExit(5000)) "Second launcher did not exit"
  $checks.Add("repeatLaunch")

  # The real browser must prove both first choices before API-level continuity
  # checks add any synthetic jobs. Browser cookies/state stay in runner temp.
  $evidence.browser = @{fresh=$null;resume=$null}
  $evidence.browser.fresh = Browser-Proof $first "fresh"

  $seed = Api "/api/seed" "POST" @{}
  Assert ($seed.jobs.Count -gt 0) "Synthetic sample load returned no jobs"
  $deadline = [DateTime]::UtcNow.AddMinutes(5)
  do {
    $samples = Api "/api/seed/status"
    $failedJobs = @($samples.jobs | Where-Object {$_.status -eq "failed"})
    Assert ($failedJobs.Count -eq 0) "Real sample conversion failed"
    $pending = @($samples.jobs | Where-Object {$_.status -notin @("completed", "completed_unverified")})
    if ($pending.Count -eq 0) { break }
    Start-Sleep -Seconds 2
  } while ([DateTime]::UtcNow -lt $deadline)
  Assert ($samples.jobCount -gt 0 -and $pending.Count -eq 0) "Real sample conversion timed out"
  foreach ($job in $samples.jobs) {
    $detail = Api "/api/jobs/$($job.id)"
    Assert ($null -ne $detail.conversionReport) "Completed sample lacks a real conversion report"
  }
  $checks.Add("sampleConversion")
  $sampleIds = @($samples.jobs.id | Sort-Object)
  # Real local-storage API round trip, preserved across package replacement.
  $bytes = [Text.Encoding]::UTF8.GetBytes("Synthetic Windows smoke object " + [guid]::NewGuid())
  $ticket = Api "/api/uploads/request-url" "POST" @{name="synthetic-smoke.txt";size=$bytes.Length;contentType="text/plain"}
  $putUrl = [string]$ticket.uploadURL
  if ($putUrl.StartsWith("/")) { $putUrl = $url + $putUrl }
  Assert ($putUrl.StartsWith("$url/")) "Upload escaped local server"
  $uploaded = Invoke-RestMethod $putUrl -Method Put -Body $bytes -ContentType "text/plain" -Headers @{Origin=$url}
  $objectPath = $uploaded.objectPath
  $download = Join-Path $base "before.bin"
  Invoke-WebRequest ($url+$objectPath) -OutFile $download -UseBasicParsing
  $objectHash = (Get-FileHash $download -Algorithm SHA256).Hash
  # Create nondefault, encrypted application settings through the historical
  # APIs, not direct SQL. Reading them after upgrade also proves key continuity.
  $retention = Api "/api/admin/local-backups/retention" "PUT" @{keepLast=7}
  Assert ($retention.retention.configured -eq $true -and $retention.retention.keepLast -eq 7) "Historical retention setting was not saved"
  $schedule = Api "/api/admin/local-backups/schedule" "PUT" @{enabled=$false}
  Assert ($schedule.schedule.configured -eq $true -and $schedule.schedule.enabled -eq $false) "Historical backup schedule was not saved"
  $namingConfig = @{pattern="{TableName}.{MeasureName}";prefix="Historical_";folderRules=@();defaultFolder="Synthetic upgrade";sanitize=$true}
  $naming = Api "/api/admin/measure-naming" "PUT" $namingConfig
  Assert ($naming.configured -eq $true -and $naming.config.prefix -eq "Historical_") "Historical measure naming setting was not saved"
  $settingsBefore = [ordered]@{
    retention=(Api "/api/admin/local-backups").retention
    schedule=(Api "/api/admin/local-backups").schedule
    naming=(Api "/api/admin/measure-naming")
  } | ConvertTo-Json -Depth 15 -Compress
  Write-Utf8 "$base/settings-before.json" $settingsBefore
  $backup = Api "/api/admin/local-backups" "POST" @{}
  Assert-RunnerPath $backup.backupDir
  Assert ($backup.sizeBytes -gt 0 -and (Test-Path $backup.backupDir)) "Historical package did not create a real backup"
  # A different-version launcher must refuse reuse, not stop the old server.
  $mismatch = Launch $second $workspace "error"
  Assert ($mismatch.result.status.message -match "different VizShift instance \(version\)") "New candidate did not reject older-version reuse"
  Assert ($mismatch.process.WaitForExit(5000)) "Version-mismatch launcher did not exit"
  Assert (-not $owner.HasExited) "Candidate stopped the historical launcher"
  $stillOld = Api "/api/desktop/status"
  Assert ($stillOld.ready -eq $true -and $stillOld.instanceId -eq $status.instanceId -and $stillOld.version -eq $release.version) "Historical server was changed or stopped on rejected reuse"
  Quit $first $workspace $owner $false; $owner = $null
  Assert (Test-Path "$workspace/vizshift.db") "Stable database missing"
  & "$first/runtime/node.exe" "$PSScriptRoot/upgrade-state.cjs" snapshot --package $first --workspace $workspace --run-root $base --output "$base/before-upgrade.json"
  Assert ($LASTEXITCODE -eq 0) "Historical committed state snapshot failed"
  # Freeze the historical backup and its separate object-storage companion
  # before upgrading anything. Private snapshots, DBs and keys stay in $base.
  & "$first/runtime/node.exe" "$PSScriptRoot/upgrade-state.cjs" capture-backup --before "$base/before-upgrade.json" --backup $backup.backupDir --run-root $base --output "$base/restore-fixture.json"
  Assert ($LASTEXITCODE -eq 0) "Historical backup recovery fixture failed; no data was upgraded"
  & "$second/runtime/node.exe" "$PSScriptRoot/upgrade-state.cjs" plan --before "$base/before-upgrade.json" --candidate $second --run-root $base --output "$base/migration-plan.json"
  Assert ($LASTEXITCODE -eq 0) "Actual pending migration plan failed; no data was upgraded"
  $plan = Get-Content "$base/migration-plan.json" -Raw | ConvertFrom-Json
  $evidence.pendingMigrationsBeforeUpgrade = @($plan.pendingMigrations)
  Assert ((Get-FileHash "$first/app/release.json" -Algorithm SHA256).Hash -eq $baselineReleaseHash) "Historical release metadata was modified"
  # Remove original extraction to detect accidental package-local references.
  Remove-Item $first -Recurse -Force
  $replacement = Launch $second $workspace "ready"; $owner = $replacement.process
  Assert ($replacement.result.status.version -eq $manifest.version -and $replacement.result.status.revision -eq $manifest.revision) "Replacement did not run the actual candidate release"
  Assert ($replacement.result.status.workspaceId -eq $status.workspaceId) "Workspace ID changed during replacement"
  Assert ($replacement.result.status.instanceId -ne $status.instanceId) "Replacement reused stale instance"
  $after = Api "/api/seed/status"
  Assert ((@($after.jobs.id | Sort-Object) -join ",") -eq ($sampleIds -join ",")) "DB records lost during package replacement"
  $settingsAfter = [ordered]@{
    retention=(Api "/api/admin/local-backups").retention
    schedule=(Api "/api/admin/local-backups").schedule
    naming=(Api "/api/admin/measure-naming")
  } | ConvertTo-Json -Depth 15 -Compress
  Write-Utf8 "$base/settings-after.json" $settingsAfter
  & "$second/runtime/node.exe" -e "const f=require('node:fs'),u=require('node:util');if(!u.isDeepStrictEqual(JSON.parse(f.readFileSync(process.argv[1],'utf8')),JSON.parse(f.readFileSync(process.argv[2],'utf8'))))process.exit(1)" "$base/settings-before.json" "$base/settings-after.json"
  Assert ($LASTEXITCODE -eq 0) "Saved settings changed or could no longer be decrypted"
  $listedBackups = Api "/api/admin/local-backups"
  Assert (@($listedBackups.backups).Count -gt 0) "Candidate cannot list the historical backup"
  $repeatCandidate = Launch $second $workspace "reused"
  Assert ($repeatCandidate.result.status.instanceId -eq $replacement.result.status.instanceId) "Candidate repeat launch did not reuse its verified server"
  Assert ($repeatCandidate.process.WaitForExit(5000)) "Candidate repeated launcher did not exit"
  Assert ((Get-FileHash "$second/app/release.json" -Algorithm SHA256).Hash -eq $candidateReleaseHash) "Candidate release metadata was modified"
  Invoke-WebRequest ($url+$objectPath) -OutFile (Join-Path $base "after.bin") -UseBasicParsing
  Assert ((Get-FileHash (Join-Path $base "after.bin") -Algorithm SHA256).Hash -eq $objectHash) "Stored object lost during replacement"
  $evidence.browser.resume = Browser-Proof $second "resume"
  $checks.Add("browserJourney")
  Quit $second $workspace $owner; $owner = $null
  & "$second/runtime/node.exe" "$PSScriptRoot/upgrade-state.cjs" snapshot --package $second --workspace $workspace --run-root $base --output "$base/after-upgrade.json"
  Assert ($LASTEXITCODE -eq 0) "Candidate committed state snapshot failed"
  & "$second/runtime/node.exe" "$PSScriptRoot/upgrade-state.cjs" compare --before "$base/before-upgrade.json" --after "$base/after-upgrade.json" --candidate $second --run-root $base --output "$base/upgrade-comparison.json"
  Assert ($LASTEXITCODE -eq 0) "Historical state or schema continuity failed"
  $comparison = Get-Content "$base/upgrade-comparison.json" -Raw | ConvertFrom-Json
  $evidence.upgrade.preservation = $comparison.preservation
  foreach ($flag in @("browserResume", "userIdentity", "settingsApi", "objectRoundTrip")) {
    $evidence.upgrade.preservation | Add-Member -NotePropertyName $flag -NotePropertyValue $true
  }
  $evidence.upgrade.schema = $comparison.schema
  # Retained bytes/integrity are NOT restore proof. Each case uses the supported
  # restore implementation and an independently minted, initially empty workspace.
  # The encrypted case wraps the exact historical backup with the candidate's
  # supported AES-GCM helper; it does not claim the old binary created encryption.
  $evidence.upgrade.backupRestore.status = "failed"
  $beforeSnapshot = Get-Content "$base/before-upgrade.json" -Raw | ConvertFrom-Json
  foreach ($kind in @("plain", "encrypted")) {
    $evidence.upgrade.backupRestore[$kind] = @{status="failed"}
    & "$second/runtime/node.exe" "$PSScriptRoot/upgrade-state.cjs" restore-backup --fixture "$base/restore-fixture.json" --candidate $second --kind $kind --run-root $base --output "$base/restore-$kind.json"
    Assert ($LASTEXITCODE -eq 0) "Historical $kind backup restore failed in its disposable workspace"
    $restoreReceipt = Get-Content "$base/restore-$kind.json" -Raw | ConvertFrom-Json
    $restoreWorkspace = [string]$restoreReceipt.workspace
    Assert-RunnerPath $restoreWorkspace
    Assert ($restoreWorkspace -ne $workspace) "Restore must never target the working upgrade fixture"
    $restored = Launch $second $restoreWorkspace "ready"; $owner = $restored.process
    Assert ($restored.result.status.version -eq $manifest.version -and $restored.result.status.revision -eq $manifest.revision) "Restored backup did not open with the actual candidate"
    Assert ($restored.result.status.paths.data -eq $restoreWorkspace -and $restored.result.status.workspaceId -ne $status.workspaceId) "Restored workspace is not independent of the working upgrade fixture"

    # Every baseline conversion, including the browser-created upload, must have
    # exactly its backed-up report through the NEW package's real API.
    $restoredReports = [Collections.Generic.List[object]]::new()
    foreach ($sourceJob in $beforeSnapshot.conversions) {
      $restoredJob = Api "/api/jobs/$($sourceJob.id)"
      Assert ($null -ne $restoredJob.conversionReport) "Restored conversion has no report"
      $restoredReports.Add(@{id=$restoredJob.id;conversionReport=$restoredJob.conversionReport})
    }
    Write-Utf8 "$base/restored-reports-$kind.json" (ConvertTo-Json -InputObject $restoredReports.ToArray() -Depth 100 -Compress)
    & "$second/runtime/node.exe" -e "const f=require('node:fs'),u=require('node:util');const before=JSON.parse(f.readFileSync(process.argv[1],'utf8')).conversions.map(r=>({id:r.id,conversionReport:JSON.parse(r.conversion_report)}));const after=JSON.parse(f.readFileSync(process.argv[2],'utf8'));const sort=a=>a.sort((x,y)=>x.id.localeCompare(y.id));if(!u.isDeepStrictEqual(sort(before),sort(after)))process.exit(1)" "$base/before-upgrade.json" "$base/restored-reports-$kind.json"
    Assert ($LASTEXITCODE -eq 0) "Restored conversion IDs or reports differ through the candidate API"
    $restoredSettings = [ordered]@{
      retention=(Api "/api/admin/local-backups").retention
      schedule=(Api "/api/admin/local-backups").schedule
      naming=(Api "/api/admin/measure-naming")
    } | ConvertTo-Json -Depth 15 -Compress
    Write-Utf8 "$base/restored-settings-$kind.json" $restoredSettings
    & "$second/runtime/node.exe" -e "const f=require('node:fs'),u=require('node:util');if(!u.isDeepStrictEqual(JSON.parse(f.readFileSync(process.argv[1],'utf8')),JSON.parse(f.readFileSync(process.argv[2],'utf8'))))process.exit(1)" "$base/settings-before.json" "$base/restored-settings-$kind.json"
    Assert ($LASTEXITCODE -eq 0) "Restored settings changed or the backed-up session key could not decrypt them"
    Invoke-WebRequest ($url+$objectPath) -OutFile "$base/restored-object-$kind.bin" -UseBasicParsing
    Assert ((Get-FileHash "$base/restored-object-$kind.bin" -Algorithm SHA256).Hash -eq $objectHash) "Restored storage companion cannot serve the original object"
    Quit $second $restoreWorkspace $owner; $owner = $null

    & "$second/runtime/node.exe" "$PSScriptRoot/upgrade-state.cjs" compare-restored --fixture "$base/restore-fixture.json" --restored "$base/restore-$kind.json" --candidate $second --run-root $base --output "$base/restore-$kind-comparison.json"
    Assert ($LASTEXITCODE -eq 0) "Restored $kind backup state, schema or source immutability check failed"
    $restoredComparison = Get-Content "$base/restore-$kind-comparison.json" -Raw | ConvertFrom-Json
    foreach ($flag in @("candidateOpened", "conversionReportsApi", "settingsApi", "objectRoundTrip")) {
      $restoredComparison | Add-Member -NotePropertyName $flag -NotePropertyValue $true
    }
    $restoredComparison | Add-Member -NotePropertyName status -NotePropertyValue "passed"
    $restoredComparison | Add-Member -NotePropertyName completedAt -NotePropertyValue ([DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", [Globalization.CultureInfo]::InvariantCulture))
    $evidence.upgrade.backupRestore[$kind] = $restoredComparison
  }
  $evidence.upgrade.backupRestore.status = "passed"
  $checks.Add("backupRestore")
  $evidence.upgrade.status = "passed"
  $evidence.upgrade.historicalReleaseTested = $true
  $checks.Add("packageReplacement")
  $checks.Add("historicalUpgrade")
  # Exercise actual GUI-launcher noninteractive consent seam + Windows deny-write
  # file handles on a normal legacy extracted-folder layout, using real app state.
  $legacy = Join-Path $base "Old extracted source"
  $importedWorkspace = Join-Path $base "Imported stable workspace"
  New-Item "$legacy/data" -ItemType Directory -Force | Out-Null
  Copy-Item $workspace "$legacy/.data" -Recurse
  Move-Item "$legacy/.data/storage" "$legacy/data/storage"
  $sourceHashes = @{}
  Get-ChildItem $legacy -File -Recurse -Force | ForEach-Object {
    $sourceHashes[$_.FullName] = (Get-FileHash $_.FullName -Algorithm SHA256).Hash
  }
  $writer = [IO.File]::Open("$legacy/.data/vizshift.db", [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::ReadWrite)
  try {
    $locked = Launch $second $importedWorkspace "error" $legacy
    Assert ($locked.result.status.message -match "still open for writing") "Importer failed to detect Windows source writer"
    Assert ($locked.process.WaitForExit(5000)) "Blocked import launcher did not exit"
    Assert (-not (Test-Path "$importedWorkspace/vizshift.db")) "Blocked import published a database"
  } finally { $writer.Dispose() }
  $imported = Launch $second $importedWorkspace "ready" $legacy
  $owner = $imported.process
  # From here cleanup must refer to the imported workspace.
  $workspace = $importedWorkspace
  $importedSamples = Api "/api/seed/status"
  Assert ((@($importedSamples.jobs.id | Sort-Object) -join ",") -eq ($sampleIds -join ",")) "Carry-over lost conversion jobs"
  Invoke-WebRequest ($url+$objectPath) -OutFile (Join-Path $base "imported.bin") -UseBasicParsing
  Assert ((Get-FileHash (Join-Path $base "imported.bin") -Algorithm SHA256).Hash -eq $objectHash) "Carry-over lost object bytes"
  Assert (Test-Path "$workspace/carry-over-manifest.json") "Carry-over verification manifest missing"
  Quit $second $workspace $owner; $owner = $null
  $afterSource = @(Get-ChildItem $legacy -File -Recurse -Force)
  Assert ($afterSource.Count -eq $sourceHashes.Count) "Import changed original source inventory"
  foreach ($entry in $afterSource) {
    Assert ($sourceHashes[$entry.FullName] -eq (Get-FileHash $entry.FullName -Algorithm SHA256).Hash) "Import changed original source bytes"
  }
  $collision = Launch $second $workspace "error" $legacy
  Assert ($collision.result.status.message -match "never overwrites") "Import did not reject an established destination"
  Assert ($collision.process.WaitForExit(5000)) "Collision launcher did not exit"
  $checks.Add("offlineCarryOver")
  # Hash is checked again before attesting the original, unchanged ZIP.
  Assert ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant() -eq $manifest.sha256) "Artifact changed during verification"
  Assert ((Get-FileHash $baselineZip -Algorithm SHA256).Hash.ToLowerInvariant() -eq $baselinePin.baseline.sha256) "Retained baseline changed during verification"
  # Explicit string with UTC Z suffix, accepted by z.string().datetime().
  $completed = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", [Globalization.CultureInfo]::InvariantCulture)
  $manifest.verification = @{status="passed";platform="win32";completedAt=$completed;checks=$checks.ToArray();upgrade=$evidence.upgrade}
  $manifest.securityAudit = @{candidateZipSha256=$manifest.sha256;packageLockSha256=$auditAttestation.packageLockSha256;inventorySha256=$inventoryHash;completedAt=$auditAttestation.completedAt}
  Write-Utf8 $manifestPath ($manifest | ConvertTo-Json -Depth 20)
  $evidence.status="passed"; $evidence.completedAt=$completed
} catch {
  $evidence.error = $_.Exception.Message
  $manifest.verification.status = "not_run"
  $manifest.verification.completedAt = $null
  $manifest.securityAudit = $null
  Write-Utf8 $manifestPath ($manifest | ConvertTo-Json -Depth 20)
  throw
} finally {
  $evidence.checks = $checks.ToArray()
  Write-Utf8 "$out/verification.json" ($evidence | ConvertTo-Json -Depth 20)
  if ($listener) { $listener.Stop() }
  if ($owner -and -not $owner.HasExited) {
    # Only the launcher-owned server receives shutdown; never kill a port owner.
    try {
      Quit $activePackage $activeWorkspace $owner ($activePackage -eq $second)
    } catch { Write-Warning "Smoke server did not drain. Workspace retained at $base; no forced termination or restore attempted." }
  }
  # Retain failure workspace on runner for investigation, never upload its DB/logs.
  if ($evidence.status -eq "passed") { Remove-Item $base -Recurse -Force }
}