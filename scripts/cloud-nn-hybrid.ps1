<#
.SYNOPSIS
  Crash-resumable Local-Only (i9-14900K + RTX 4090 bf16) or Hybrid (+ Cloud Batch Spot)
  neural network shard generator and trainer for Ububall.
  Defaults to `-Suite "unified"`, training one universal 403 KiB `web/assets/ububall-net.bin`
  covering Standard, Pulse, Classic, Blitz, 1v1..8v8, and Custom rules.
  Compatible with Windows PowerShell 5.1 and PowerShell 7+.

.EXAMPLE
  # 100% Local Gen-1 on your PC (zero Cloud / GCP setup; checkpoints every 500 matches at BelowNormal CPU priority):
  .\scripts\cloud-nn-hybrid.ps1 -LocalOnly -RunTag "v35-gen1" -Preset "balanced"

.EXAMPLE
  # Pooled Gen-1 + Gen-2 Local polish pass (freezes a backup of Gen-1 teacher, generates 10k mixed Gen-2 matches, and trains on Gen-1 + Gen-2 shards together):
  .\scripts\cloud-nn-hybrid.ps1 -LocalOnly -RunTag "v35-gen2" -Preset "mixed" -LocalTasksUnified 20 `
    -SeedOffset 100000 -TeacherWeights "web/assets/ububall-net.bin" -ExtraShards "personal/nn-shards/v35-gen1-uni"

.EXAMPLE
  # Hybrid Cloud Batch Spot + Local PC:
  .\scripts\cloud-nn-hybrid.ps1 -ProjectId "ububall-nn" -RunTag "v35-gen1" -BuildImage
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-z0-9][a-z0-9-]{1,32}[a-z0-9]$')]
  [string]$RunTag,

  [switch]$LocalOnly,

  [string]$ProjectId = "",

  [ValidateSet("unified", "custom", "standard", "pulse", "all")]
  [string]$Suite = "unified",

  [string]$Region = "us-central1",
  [string]$BucketName = "",
  [string]$RepoName = "ububall-nn",
  [string]$ImageTag = "latest",

  [string]$MachineType = "e2-highcpu-16",
  [int]$CloudParallelism = 2,
  [int]$LocalThreads = 28,
  [bool]$BelowNormalPriority = $true,

  [int]$MatchesPerTask = 1000,
  [int]$CloudTasksUnified = 10,
  [int]$LocalTasksUnified = 20,
  [int]$CloudTasksCustom = 8,
  [int]$LocalTasksCustom = 16,
  [int]$CloudTasksStandard = 8,
  [int]$LocalTasksStandard = 16,
  [int]$CloudTasksPulse = 6,
  [int]$LocalTasksPulse = 12,

  [int]$SeedOffset = 0,
  [string]$TeacherWeights = "",
  [string[]]$ExtraShards = @(),
  [string]$Preset = "mixed",
  [switch]$BuildImage,
  [switch]$SkipTrain,

  [string]$PythonExe = "python",
  [int]$EntityHidden = 64,
  [int]$AttnHeads = 4,
  [int]$BatchSize = 4096
)

$ErrorActionPreference = "Stop"
if ($PSVersionTable.PSVersion.Major -ge 7) {
  $PSNativeCommandUseErrorActionPreference = $false
}

if ($LocalOnly) {
  if ($BuildImage) {
    throw "-BuildImage cannot be combined with -LocalOnly."
  }
  $CloudTasksUnified = 0
  $CloudTasksCustom = 0
  $CloudTasksStandard = 0
  $CloudTasksPulse = 0
  # Default to 500-match slices (exact 10x multiple of the 50-match 40/40/20 stratum) for faster local checkpoints
  if (-not $PSBoundParameters.ContainsKey("MatchesPerTask")) {
    $MatchesPerTask = 500
  }
  if (-not $PSBoundParameters.ContainsKey("LocalTasksUnified")) {
    $LocalTasksUnified = 40
  }
  if (-not $PSBoundParameters.ContainsKey("LocalTasksCustom")) {
    $LocalTasksCustom = 40
  }
  if (-not $PSBoundParameters.ContainsKey("LocalTasksStandard")) {
    $LocalTasksStandard = 32
  }
  if (-not $PSBoundParameters.ContainsKey("LocalTasksPulse")) {
    $LocalTasksPulse = 24
  }
}

$NeedsCloud = (-not $LocalOnly) -and (
  $BuildImage -or
  ($Suite -eq "unified" -and $CloudTasksUnified -gt 0) -or
  ($Suite -in @("standard", "all") -and $CloudTasksStandard -gt 0) -or
  ($Suite -in @("pulse", "all") -and $CloudTasksPulse -gt 0) -or
  ($Suite -in @("custom", "all") -and $CloudTasksCustom -gt 0)
)

if ($NeedsCloud -and [string]::IsNullOrWhiteSpace($ProjectId)) {
  throw "-ProjectId is required unless -LocalOnly is set (or CloudTasks is 0)."
}

$GcloudBin = if (Get-Command "gcloud.cmd" -ErrorAction SilentlyContinue) { "gcloud.cmd" } else { "gcloud" }

function Invoke-GcloudStream {
  param([Parameter(Mandatory = $true)][string[]]$ArgsList)
  $PrevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $GcloudBin @ArgsList 2>&1 | ForEach-Object { Write-Host "$_" }
    $Code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $PrevEap
  }
  if ($Code -ne 0) {
    throw "gcloud $($ArgsList -join ' ') failed with exit code $Code."
  }
}

function Invoke-GcloudJson {
  param([Parameter(Mandatory = $true)][string[]]$ArgsList)
  $PrevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $Raw = & $GcloudBin @ArgsList 2>$null
    $Code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $PrevEap
  }
  if ($Code -ne 0) {
    throw "gcloud $($ArgsList -join ' ') failed with exit code $Code."
  }
  return ($Raw -join "`n") | ConvertFrom-Json
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if ($NeedsCloud -and [string]::IsNullOrWhiteSpace($BucketName)) {
  $BucketName = "$ProjectId-ububall-nn-shards"
}

$ResolvedTeacher = ""
if (-not [string]::IsNullOrWhiteSpace($TeacherWeights)) {
  $CandTeacher = if ([System.IO.Path]::IsPathRooted($TeacherWeights)) { $TeacherWeights } else { Join-Path $RepoRoot $TeacherWeights }
  if (-not (Test-Path $CandTeacher)) {
    throw "TeacherWeights file not found: $CandTeacher"
  }
  $ResolvedTeacher = (Resolve-Path $CandTeacher).Path
}

$ResolvedExtraShards = @()
foreach ($es in $ExtraShards) {
  if ([string]::IsNullOrWhiteSpace($es)) { continue }
  $CandDir = if ([System.IO.Path]::IsPathRooted($es)) { $es } else { Join-Path $RepoRoot $es }
  if (-not (Test-Path $CandDir)) {
    throw "ExtraShards directory not found: $CandDir"
  }
  $ResolvedExtraShards += (Resolve-Path $CandDir).Path
}

$Vcpus = 16
$CpuMilli = 16000
$MemoryMib = 12288
$BootDiskType = "pd-balanced"
$ImageUri = ""
if ($NeedsCloud) {
  if ($MachineType -notmatch '-(\d+)$') {
    throw "Could not parse vCPU count from MachineType '$MachineType' (expected e.g. e2-highcpu-16 or n2d-highcpu-16)."
  }
  $Vcpus = [int]$Matches[1]
  $CpuMilli = $Vcpus * 1000
  $MibPerVcpu = if ($MachineType -match '^(e2|n2|n2d|n1|c2d)-highcpu-') { 768 } else { 1536 }
  $MemoryMib = [Math]::Max(1536, $Vcpus * $MibPerVcpu)
  $BootDiskType = if ($MachineType -match '^(c3|c4|n4|h3|h4|a3|a4|m3|m4|z3)') { "hyperdisk-balanced" } else { "pd-balanced" }
  $ImageUri = "$Region-docker.pkg.dev/$ProjectId/$RepoName/shard-gen:$ImageTag"
}

$JobDir = Join-Path $RepoRoot "personal/cloud-jobs"
if ($NeedsCloud) {
  New-Item -ItemType Directory -Force -Path $JobDir | Out-Null
}

# 1. Optional one-time Cloud Build so container matches current local shared/ububall-physics.js (P.VERSION)
if ($BuildImage) {
  Write-Host "==> Building multi-arch worker image ($ImageUri) with current local physics via Cloud Build..." -ForegroundColor Cyan
  Push-Location $RepoRoot
  $CopiedIgnore = $false
  $RootDockerIgnore = Join-Path $RepoRoot ".dockerignore"
  try {
    $DockerIgnoreSrc = Join-Path $RepoRoot "cloud/nn-batch/.dockerignore"
    if (-not (Test-Path $RootDockerIgnore) -and (Test-Path $DockerIgnoreSrc)) {
      Copy-Item $DockerIgnoreSrc $RootDockerIgnore
      $CopiedIgnore = $true
    }
    Invoke-GcloudStream -ArgsList @(
      "builds", "submit",
      "--project=$ProjectId",
      "--config=cloud/nn-batch/cloudbuild.yaml",
      "--substitutions=_IMAGE_URI=$ImageUri",
      "."
    )
  } finally {
    if ($CopiedIgnore -and (Test-Path $RootDockerIgnore)) { Remove-Item $RootDockerIgnore -Force }
    Pop-Location
  }
}

function Invoke-HybridPass {
  param(
    [string]$PassKey,
    [string]$Mode,
    [int]$BaseSeed,
    [int]$CloudTasks,
    [int]$LocalTasks,
    [int]$HiddenDim,
    [int]$Epochs,
    [string]$PolicyFocus,
    [string]$OutWeights,
    [bool]$IsV4 = $false
  )

  $EffSeed = $BaseSeed + $SeedOffset
  $RunId = "$RunTag-$PassKey"
  $TotalTasks = $CloudTasks + $LocalTasks
  $GcsRunUri = if ($CloudTasks -gt 0) { "gs://$BucketName/runs/$RunId" } else { "" }
  $LocalShardDir = Join-Path $RepoRoot "personal/nn-shards/$RunId"
  New-Item -ItemType Directory -Force -Path $LocalShardDir | Out-Null

  # Freeze a snapshot of TeacherWeights for this run so mid-run test trainings or final output overwrites
  # never mutate the teacher mid-stream and the prior generation's weights stay preserved on disk.
  $ActiveTeacher = $ResolvedTeacher
  if ($ResolvedTeacher) {
    $TeacherDir = Join-Path $RepoRoot "personal/teachers"
    New-Item -ItemType Directory -Force -Path $TeacherDir | Out-Null
    $FrozenTeacher = Join-Path $TeacherDir "$RunId-teacher.bin"
    if (-not (Test-Path $FrozenTeacher)) {
      Copy-Item $ResolvedTeacher $FrozenTeacher -Force
      Write-Host "==> Preserved frozen teacher snapshot at $FrozenTeacher" -ForegroundColor Cyan
    } else {
      Write-Host "==> Reusing frozen teacher snapshot at $FrozenTeacher" -ForegroundColor DarkGray
    }
    $ActiveTeacher = $FrozenTeacher
  }

  $JobName = $null
  if ($CloudTasks -gt 0) {
    $StateFile = Join-Path $JobDir "active-$RunId.txt"
    if (Test-Path $StateFile) {
      $SavedJob = (Get-Content $StateFile -Raw).Trim()
      if ($SavedJob) {
        Write-Host "==> Found existing Cloud Batch job '$SavedJob' for '$RunId' (resuming without duplicate submission)." -ForegroundColor Yellow
        $JobName = $SavedJob
      }
    }
  }

  # Submit Cloud Batch Spot job in background (t000 .. t{CloudTasks-1}) if enabled and not already submitted
  if (-not $JobName -and $CloudTasks -gt 0) {
    $CloudTeacherPath = ""
    if ($ActiveTeacher) {
      $WeightsLeaf = Split-Path $ActiveTeacher -Leaf
      $GcsTeacherUri = "gs://$BucketName/models/$WeightsLeaf"
      Write-Host "==> [Cloud] Uploading Gen-2 teacher weights ($WeightsLeaf) to $GcsTeacherUri..." -ForegroundColor Cyan
      Invoke-GcloudStream -ArgsList @("storage", "cp", $ActiveTeacher, $GcsTeacherUri, "--project=$ProjectId")
      $CloudTeacherPath = "/mnt/disks/shards/models/$WeightsLeaf"
    }

    $TemplatePath = Join-Path $RepoRoot "cloud/nn-batch/batch-job.template.json"
    $JobObj = Get-Content $TemplatePath -Raw | ConvertFrom-Json
    $EffPar = [Math]::Min($CloudTasks, $CloudParallelism)
    $CmdList = @(
      "--matches", "$MatchesPerTask",
      "--seed", "$EffSeed",
      "--mode", "$Mode",
      "--preset", "$Preset",
      "--threads", "$Vcpus"
    )
    if ($CloudTeacherPath) {
      $CmdList += @("--teacher-weights", "$CloudTeacherPath")
    }
    $JobObj.taskGroups[0].taskCount = $CloudTasks
    $JobObj.taskGroups[0].parallelism = $EffPar
    $JobObj.taskGroups[0].taskSpec.computeResource.cpuMilli = $CpuMilli
    $JobObj.taskGroups[0].taskSpec.computeResource.memoryMib = $MemoryMib
    $JobObj.taskGroups[0].taskSpec.volumes[0].gcs.remotePath = $BucketName
    $JobObj.taskGroups[0].taskSpec.environment.variables.UBUBALL_RUN_ID = $RunId
    $JobObj.taskGroups[0].taskSpec.runnables[0].container.imageUri = $ImageUri
    $JobObj.taskGroups[0].taskSpec.runnables[0].container.commands = $CmdList
    $JobObj.allocationPolicy.location.allowedLocations = @("regions/$Region")
    $JobObj.allocationPolicy.instances[0].policy.machineType = $MachineType
    $JobObj.allocationPolicy.instances[0].policy.bootDisk.type = $BootDiskType

    $RenderedJobPath = Join-Path $JobDir "batch-$RunId.json"
    $JsonText = $JobObj | ConvertTo-Json -Depth 12
    [System.IO.File]::WriteAllText($RenderedJobPath, $JsonText, (New-Object System.Text.UTF8Encoding($false)))

    $JobName = "ububall-$RunId-$(Get-Date -Format 'MMdd-HHmm')"
    $CloudMatches = $CloudTasks * $MatchesPerTask
    Write-Host "==> [Cloud] Submitting '$JobName': $CloudMatches matches across $CloudTasks tasks (t000..t$(($CloudTasks - 1).ToString('000'))) on $($EffPar * $Vcpus) Spot vCPUs ($MachineType)..." -ForegroundColor Cyan
    Invoke-GcloudStream -ArgsList @(
      "batch", "jobs", "submit", $JobName,
      "--project=$ProjectId",
      "--location=$Region",
      "--config=$RenderedJobPath"
    )
    [System.IO.File]::WriteAllText($StateFile, $JobName, (New-Object System.Text.UTF8Encoding($false)))
  }

  # Run Local slices (Ctrl+C resumable via manifest_tNNN.json checkpoints)
  if ($LocalTasks -gt 0) {
    $LocalMatches = $LocalTasks * $MatchesPerTask
    $PrioNote = if ($BelowNormalPriority) { ", priority=BelowNormal" } else { "" }
    Write-Host "==> [Local PC] Running $LocalMatches matches across $LocalTasks checkpointed slices (t$($CloudTasks.ToString('000'))..t$(($TotalTasks - 1).ToString('000'))) using $LocalThreads threads$PrioNote..." -ForegroundColor Green
    Write-Host "    (Safe to Ctrl+C anytime; re-running skips every completed manifest_tNNN.json slice.)" -ForegroundColor DarkGray

    $SelfProc = [System.Diagnostics.Process]::GetCurrentProcess()
    $PrevPrio = $SelfProc.PriorityClass
    try {
      if ($BelowNormalPriority) {
        $SelfProc.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::BelowNormal
      }
      for ($t = $CloudTasks; $t -lt $TotalTasks; $t++) {
        $Tag = "t" + $t.ToString("000")
        $ManifestPath = Join-Path $LocalShardDir "manifest_$Tag.json"
        if (Test-Path $ManifestPath) {
          Write-Host "  [Local $Tag/$($TotalTasks - 1)] Already complete ($ManifestPath exists), skipping." -ForegroundColor DarkGray
          continue
        }
        $SliceNum = ($t - $CloudTasks) + 1
        Write-Host "  [Local $Tag ($SliceNum/$LocalTasks)] Generating $MatchesPerTask matches ($Mode, preset=$Preset, threads=$LocalThreads)..." -ForegroundColor Green
        $GenArgs = @(
          (Join-Path $RepoRoot "scripts/nn-generate.cjs"),
          "--task-index", "$t",
          "--task-count", "$TotalTasks",
          "--matches", "$MatchesPerTask",
          "--seed", "$EffSeed",
          "--mode", "$Mode",
          "--preset", "$Preset",
          "--threads", "$LocalThreads",
          "--out", "$LocalShardDir"
        )
        if ($ActiveTeacher) {
          $GenArgs += @("--teacher-weights", "$ActiveTeacher")
        }
        & node @GenArgs
        if ($LASTEXITCODE -ne 0) {
          throw "Local nn-generate failed on slice $Tag with exit code $LASTEXITCODE."
        }
      }
    } finally {
      if ($BelowNormalPriority) {
        $SelfProc.PriorityClass = $PrevPrio
      }
    }
  }

  # Wait for Cloud Batch slices (t000 .. t{CloudTasks-1}) and download them if running Hybrid
  if ($JobName) {
    Write-Host "==> [Cloud] Waiting for Cloud Batch job '$JobName' to finish remaining cloud slices..." -ForegroundColor Cyan
    while ($true) {
      $StatusJson = Invoke-GcloudJson -ArgsList @("batch", "jobs", "describe", $JobName, "--project=$ProjectId", "--location=$Region", "--format=json")
      $State = $StatusJson.status.state
      $Group0 = if ($StatusJson.status -and $StatusJson.status.taskGroups) { $StatusJson.status.taskGroups.'group0' } else { $null }
      $Counts = if ($Group0) { $Group0.counts } else { $null }
      $Succeeded = if ($Counts) { [int]$Counts.SUCCEEDED } else { 0 }
      $Running = if ($Counts) { [int]$Counts.RUNNING } else { 0 }
      $Failed = if ($Counts) { [int]$Counts.FAILED } else { 0 }
      Write-Host ("  [{0}] job={1} | state={2} | succeeded={3}/{4} | running={5} | failed={6}" -f (Get-Date -Format "HH:mm:ss"), $PassKey, $State, $Succeeded, $CloudTasks, $Running, $Failed)
      if ($State -eq "SUCCEEDED") { break }
      if ($State -in @("FAILED", "CANCELLED", "DELETION_IN_PROGRESS")) {
        throw "Cloud Batch job '$JobName' ended in state '$State'."
      }
      Start-Sleep -Seconds 25
    }

    Write-Host "==> [Cloud] Downloading $CloudTasks cloud slices from $GcsRunUri into $LocalShardDir..." -ForegroundColor Cyan
    Invoke-GcloudStream -ArgsList @("storage", "cp", "$GcsRunUri/*", "$LocalShardDir/", "--project=$ProjectId")

    $ZstFiles = @(Get-ChildItem -Path $LocalShardDir -Filter "*.bin.zst" -ErrorAction SilentlyContinue)
    if ($ZstFiles.Count -gt 0 -and (Get-Command zstd -ErrorAction SilentlyContinue)) {
      Write-Host "==> Decompressing $($ZstFiles.Count) cloud .bin.zst shards locally via zstd..." -ForegroundColor Cyan
      foreach ($zf in $ZstFiles) {
        $OutBin = $zf.FullName.Substring(0, $zf.FullName.Length - 4)
        & zstd -d -f -q $zf.FullName -o $OutBin
        Remove-Item $zf.FullName -Force
      }
    }
  }

  if (-not $SkipTrain) {
    $OutWeightsPath = Join-Path $RepoRoot $OutWeights
    $ReportPath = Join-Path $RepoRoot "personal/nn-train-$RunId.json"
    $AllShardDirs = @($ResolvedExtraShards + @($LocalShardDir))
    Write-Host "==> [RTX 4090] Training $PassKey across $($AllShardDirs.Count) shard dir(s) -> $OutWeightsPath..." -ForegroundColor Magenta
    $TrainArgs = @(
      (Join-Path $RepoRoot "scripts/train-nn.py"),
      "--shards"
    ) + $AllShardDirs + @(
      "--hidden", "$HiddenDim",
      "--epochs", "$Epochs",
      "--batch-size", "$BatchSize",
      "--policy-focus", "$PolicyFocus",
      "--out", "$OutWeightsPath",
      "--report", "$ReportPath"
    )
    if ($IsV4) {
      $TrainArgs += @("--entity-hidden", "$EntityHidden", "--heads", "$AttnHeads")
    }
    & $PythonExe @TrainArgs
    if ($LASTEXITCODE -ne 0) {
      throw "RTX 4090 training failed for $PassKey with exit code $LASTEXITCODE."
    }
  }
}

$Passes = @()
if ($Suite -eq "unified") {
  $Passes += @{
    PassKey = "uni"; Mode = "unified-v4"; BaseSeed = 100001;
    CloudTasks = $CloudTasksUnified; LocalTasks = $LocalTasksUnified;
    HiddenDim = 192; Epochs = 25; PolicyFocus = "unified";
    OutWeights = "web/assets/ububall-net.bin"; IsV4 = $true
  }
}
if ($Suite -in @("standard", "all")) {
  $Passes += @{
    PassKey = "std"; Mode = "standard-pack"; BaseSeed = 10001;
    CloudTasks = $CloudTasksStandard; LocalTasks = $LocalTasksStandard;
    HiddenDim = 256; Epochs = 25; PolicyFocus = "uniform";
    OutWeights = "web/assets/ububall-net-standard.bin"; IsV4 = $false
  }
}
if ($Suite -in @("pulse", "all")) {
  $Passes += @{
    PassKey = "pls"; Mode = "pulse-pack"; BaseSeed = 40001;
    CloudTasks = $CloudTasksPulse; LocalTasks = $LocalTasksPulse;
    HiddenDim = 256; Epochs = 25; PolicyFocus = "pulse";
    OutWeights = "web/assets/ububall-net-pulse.bin"; IsV4 = $false
  }
}
if ($Suite -in @("custom", "all")) {
  $Passes += @{
    PassKey = "cst"; Mode = "custom-v3"; BaseSeed = 100001;
    CloudTasks = $CloudTasksCustom; LocalTasks = $LocalTasksCustom;
    HiddenDim = 384; Epochs = 25; PolicyFocus = "uniform";
    OutWeights = "web/assets/ububall-net-custom.bin"; IsV4 = $false
  }
}

foreach ($p in $Passes) {
  Write-Host "`n============================================================" -ForegroundColor Cyan
  Write-Host "==> Starting Pass: $($p.PassKey) ($($p.Mode) -> $($p.OutWeights))" -ForegroundColor Cyan
  Write-Host "============================================================" -ForegroundColor Cyan
  Invoke-HybridPass @p
}

Write-Host "`n==> All requested passes ($Suite) completed cleanly!" -ForegroundColor Green
