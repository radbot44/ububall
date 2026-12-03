<#
.SYNOPSIS
  Crash-resumable Hybrid (32 Cloud Batch Spot vCPUs + Local i9-14900K + Local RTX 4090 bf16)
  neural network generator and trainer for Ububall (supports Standard v2, Pulse v2, Custom v3, or All 3).
  Compatible with Windows PowerShell 5.1 and PowerShell 7+.

.EXAMPLE
  # Regenerate ALL THREE models (Standard + Pulse + Custom) for a new physics version (builds cloud image once):
  .\scripts\cloud-nn-hybrid.ps1 -ProjectId "ububall-nn" -RunTag "v35-gen1" -Suite "all" -BuildImage

.EXAMPLE
  # Run ONLY Custom Ballistic v3 (8,000 Cloud + 16,000 Local 14900K = 24,000 matches in ~3.5 hours):
  .\scripts\cloud-nn-hybrid.ps1 -ProjectId "ububall-nn" -RunTag "v35-gen1" -Suite "custom" -BuildImage
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-z0-9][a-z0-9-]{1,32}[a-z0-9]$')]
  [string]$RunTag,

  [ValidateSet("custom", "standard", "pulse", "all")]
  [string]$Suite = "all",

  [string]$Region = "us-central1",
  [string]$BucketName = "",
  [string]$RepoName = "ububall-nn",
  [string]$ImageTag = "latest",

  [string]$MachineType = "e2-highcpu-16",
  [int]$CloudParallelism = 2,
  [int]$LocalThreads = 28,

  [int]$MatchesPerTask = 1000,
  [int]$CloudTasksCustom = 8,
  [int]$LocalTasksCustom = 16,
  [int]$CloudTasksStandard = 8,
  [int]$LocalTasksStandard = 16,
  [int]$CloudTasksPulse = 6,
  [int]$LocalTasksPulse = 12,

  [string]$Preset = "mixed",
  [switch]$BuildImage,
  [switch]$SkipTrain,

  [string]$PythonExe = "python",
  [int]$BatchSize = 4096
)

$ErrorActionPreference = "Stop"
if ($PSVersionTable.PSVersion.Major -ge 7) {
  $PSNativeCommandUseErrorActionPreference = $false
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
if ([string]::IsNullOrWhiteSpace($BucketName)) {
  $BucketName = "$ProjectId-ububall-nn-shards"
}

if ($MachineType -notmatch '-(\d+)$') {
  throw "Could not parse vCPU count from MachineType '$MachineType' (expected e.g. e2-highcpu-16 or n2d-highcpu-16)."
}
$Vcpus = [int]$Matches[1]
$CpuMilli = $Vcpus * 1000
$MibPerVcpu = if ($MachineType -match '^(e2|n2|n2d|n1|c2d)-highcpu-') { 768 } else { 1536 }
$MemoryMib = [Math]::Max(1536, $Vcpus * $MibPerVcpu)
$BootDiskType = if ($MachineType -match '^(c3|c4|n4|h3|h4|a3|a4|m3|m4|z3)') { "hyperdisk-balanced" } else { "pd-balanced" }

$ImageUri = "$Region-docker.pkg.dev/$ProjectId/$RepoName/shard-gen:$ImageTag"
$JobDir = Join-Path $RepoRoot "personal/cloud-jobs"
New-Item -ItemType Directory -Force -Path $JobDir | Out-Null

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
    [string]$OutWeights
  )

  $RunId = "$RunTag-$PassKey"
  $TotalTasks = $CloudTasks + $LocalTasks
  $GcsRunUri = "gs://$BucketName/runs/$RunId"
  $LocalShardDir = Join-Path $RepoRoot "personal/nn-shards/$RunId"
  New-Item -ItemType Directory -Force -Path $LocalShardDir | Out-Null

  $StateFile = Join-Path $JobDir "active-$RunId.txt"
  $JobName = $null
  if (Test-Path $StateFile) {
    $SavedJob = (Get-Content $StateFile -Raw).Trim()
    if ($SavedJob) {
      Write-Host "==> Found existing Cloud Batch job '$SavedJob' for '$RunId' (resuming without duplicate submission)." -ForegroundColor Yellow
      $JobName = $SavedJob
    }
  }

  # Submit Cloud Batch Spot job in background (t000 .. t{CloudTasks-1}) if not already submitted
  if (-not $JobName -and $CloudTasks -gt 0) {
    $TemplatePath = Join-Path $RepoRoot "cloud/nn-batch/batch-job.template.json"
    $JobObj = Get-Content $TemplatePath -Raw | ConvertFrom-Json
    $EffPar = [Math]::Min($CloudTasks, $CloudParallelism)
    $JobObj.taskGroups[0].taskCount = $CloudTasks
    $JobObj.taskGroups[0].parallelism = $EffPar
    $JobObj.taskGroups[0].taskSpec.computeResource.cpuMilli = $CpuMilli
    $JobObj.taskGroups[0].taskSpec.computeResource.memoryMib = $MemoryMib
    $JobObj.taskGroups[0].taskSpec.volumes[0].gcs.remotePath = $BucketName
    $JobObj.taskGroups[0].taskSpec.environment.variables.UBUBALL_RUN_ID = $RunId
    $JobObj.taskGroups[0].taskSpec.runnables[0].container.imageUri = $ImageUri
    $JobObj.taskGroups[0].taskSpec.runnables[0].container.commands = @(
      "--matches", "$MatchesPerTask",
      "--seed", "$BaseSeed",
      "--mode", "$Mode",
      "--preset", "$Preset",
      "--threads", "$Vcpus"
    )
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

  # Run Local i9-14900K slices concurrently while Cloud Batch runs in GCP!
  if ($LocalTasks -gt 0) {
    $LocalMatches = $LocalTasks * $MatchesPerTask
    Write-Host "==> [Local 14900K] Running $LocalMatches matches across $LocalTasks checkpointed slices (t$($CloudTasks.ToString('000'))..t$(($TotalTasks - 1).ToString('000'))) using $LocalThreads threads..." -ForegroundColor Green
    for ($t = $CloudTasks; $t -lt $TotalTasks; $t++) {
      $Tag = "t" + $t.ToString("000")
      $ManifestPath = Join-Path $LocalShardDir "manifest_$Tag.json"
      if (Test-Path $ManifestPath) {
        Write-Host "  [Local $Tag] Already complete ($ManifestPath exists), skipping." -ForegroundColor DarkGray
        continue
      }
      Write-Host "  [Local $Tag] Generating $MatchesPerTask matches ($Mode, threads=$LocalThreads)..." -ForegroundColor Green
      & node (Join-Path $RepoRoot "scripts/nn-generate.cjs") `
        --task-index $t `
        --task-count $TotalTasks `
        --matches $MatchesPerTask `
        --seed $BaseSeed `
        --mode $Mode `
        --preset $Preset `
        --threads $LocalThreads `
        --out "$LocalShardDir"
      if ($LASTEXITCODE -ne 0) {
        throw "Local nn-generate failed on slice $Tag with exit code $LASTEXITCODE."
      }
    }
  }

  # Wait for Cloud Batch slices (t000 .. t{CloudTasks-1}) and download them into the same folder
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
    Write-Host "==> [RTX 4090] Training $PassKey ($TotalTasks merged manifests) -> $OutWeightsPath..." -ForegroundColor Magenta
    $TrainArgs = @(
      (Join-Path $RepoRoot "scripts/train-nn.py"),
      "--shards", "$LocalShardDir",
      "--hidden", "$HiddenDim",
      "--epochs", "$Epochs",
      "--batch-size", "$BatchSize",
      "--policy-focus", "$PolicyFocus",
      "--out", "$OutWeightsPath",
      "--report", "$ReportPath"
    )
    & $PythonExe @TrainArgs
    if ($LASTEXITCODE -ne 0) {
      throw "RTX 4090 training failed for $PassKey with exit code $LASTEXITCODE."
    }
  }
}

$Passes = @()
if ($Suite -in @("standard", "all")) {
  $Passes += @{
    PassKey = "std"; Mode = "standard-pack"; BaseSeed = 10001;
    CloudTasks = $CloudTasksStandard; LocalTasks = $LocalTasksStandard;
    HiddenDim = 256; Epochs = 25; PolicyFocus = "uniform";
    OutWeights = "web/assets/ububall-net-standard.bin"
  }
}
if ($Suite -in @("pulse", "all")) {
  $Passes += @{
    PassKey = "pls"; Mode = "pulse-pack"; BaseSeed = 40001;
    CloudTasks = $CloudTasksPulse; LocalTasks = $LocalTasksPulse;
    HiddenDim = 256; Epochs = 25; PolicyFocus = "pulse";
    OutWeights = "web/assets/ububall-net-pulse.bin"
  }
}
if ($Suite -in @("custom", "all")) {
  $Passes += @{
    PassKey = "cst"; Mode = "custom-v3"; BaseSeed = 100001;
    CloudTasks = $CloudTasksCustom; LocalTasks = $LocalTasksCustom;
    HiddenDim = 384; Epochs = 25; PolicyFocus = "uniform";
    OutWeights = "web/assets/ububall-net-custom.bin"
  }
}

foreach ($p in $Passes) {
  Write-Host "`n============================================================" -ForegroundColor Cyan
  Write-Host "==> Starting Hybrid Pass: $($p.PassKey) ($($p.Mode) -> $($p.OutWeights))" -ForegroundColor Cyan
  Write-Host "============================================================" -ForegroundColor Cyan
  Invoke-HybridPass @p
}

Write-Host "`n==> All requested hybrid passes ($Suite) completed cleanly!" -ForegroundColor Green
