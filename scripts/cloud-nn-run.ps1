<#
.SYNOPSIS
  End-to-end Cloud Batch Spot runner + shard downloader + local RTX 4090 trainer for Ububall Ballistic NN.
  Compatible with both Windows PowerShell 5.1 and PowerShell 7+.
.EXAMPLE
  .\scripts\cloud-nn-run.ps1 -ProjectId "<your-project-id>" -RunId "m5-v3-gen1" -Tasks 24 -Parallelism 2 -MatchesPerTask 1000 -MachineType "e2-highcpu-16" -TrainAfterDownload
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$')]
  [string]$RunId,

  [string]$Region = "us-central1",
  [string]$BucketName = "",
  [string]$RepoName = "ububall-nn",
  [string]$ImageTag = "latest",

  [int]$Tasks = 8,
  [int]$Parallelism = 2,
  [int]$MatchesPerTask = 5000,
  [int]$Seed = 100001,
  [string]$Mode = "custom-v3",
  [string]$Preset = "mixed",
  [string]$MachineType = "c4a-highcpu-16",
  [string]$TeacherWeights = "",

  [switch]$BuildImage,
  [switch]$DownloadOnly,
  [switch]$TrainAfterDownload,

  [string]$PythonExe = "python",
  [int]$Epochs = 25,
  [int]$BatchSize = 4096,
  [int]$HiddenDim = 384,
  [string]$OutWeights = "web/assets/ububall-net-custom.bin"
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
  throw "Could not parse vCPU count from MachineType '$MachineType' (expected e.g. c4a-highcpu-16, c4-highcpu-16, or e2-highcpu-16)."
}
$Vcpus = [int]$Matches[1]
$CpuMilli = $Vcpus * 1000
# e2/n2/n2d/n1/c2d highcpu families carry ~1 GiB RAM/vCPU; c4a/c4/c3/n4 highcpu and all standard families carry >= 2 GiB/vCPU.
$MibPerVcpu = if ($MachineType -match '^(e2|n2|n2d|n1|c2d)-highcpu-') { 768 } else { 1536 }
$MemoryMib = [Math]::Max(1536, $Vcpus * $MibPerVcpu)
# Gen-3/Gen-4 families (c3, c4, c4a, c4d, n4, h3, h4d, a3, a4, m3, m4, z3) require hyperdisk-balanced boot disks; older families use pd-balanced.
$BootDiskType = if ($MachineType -match '^(c3|c4|n4|h3|h4|a3|a4|m3|m4|z3)') { "hyperdisk-balanced" } else { "pd-balanced" }

$ImageUri = "$Region-docker.pkg.dev/$ProjectId/$RepoName/shard-gen:$ImageTag"
$GcsRunUri = "gs://$BucketName/runs/$RunId"
$LocalShardDir = Join-Path $RepoRoot "personal/nn-shards/$RunId"

if (-not $DownloadOnly) {
  if ($BuildImage) {
    Write-Host "==> Building multi-arch worker image ($ImageUri) via Cloud Build..." -ForegroundColor Cyan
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

  $ExtraCommands = @()
  if (-not [string]::IsNullOrWhiteSpace($TeacherWeights)) {
    $ResolvedWeights = (Resolve-Path $TeacherWeights).Path
    $WeightsLeaf = Split-Path $ResolvedWeights -Leaf
    Write-Host "==> Uploading Gen-2 teacher weights ($WeightsLeaf) to gs://$BucketName/models/$RunId-$WeightsLeaf..." -ForegroundColor Cyan
    Invoke-GcloudStream -ArgsList @("storage", "cp", $ResolvedWeights, "gs://$BucketName/models/$RunId-$WeightsLeaf", "--project=$ProjectId")
    $ExtraCommands += @("--teacher-weights", "/mnt/disks/shards/models/$RunId-$WeightsLeaf")
  }

  $TemplatePath = Join-Path $RepoRoot "cloud/nn-batch/batch-job.template.json"
  $JobObj = Get-Content $TemplatePath -Raw | ConvertFrom-Json
  $EffParallelism = [Math]::Min($Tasks, $Parallelism)
  $JobObj.taskGroups[0].taskCount = $Tasks
  $JobObj.taskGroups[0].parallelism = $EffParallelism
  $JobObj.taskGroups[0].taskSpec.computeResource.cpuMilli = $CpuMilli
  $JobObj.taskGroups[0].taskSpec.computeResource.memoryMib = $MemoryMib
  $JobObj.taskGroups[0].taskSpec.volumes[0].gcs.remotePath = $BucketName
  $JobObj.taskGroups[0].taskSpec.environment.variables.UBUBALL_RUN_ID = $RunId
  $JobObj.taskGroups[0].taskSpec.runnables[0].container.imageUri = $ImageUri
  $BaseCmds = @(
    "--matches", "$MatchesPerTask",
    "--seed", "$Seed",
    "--mode", "$Mode",
    "--preset", "$Preset",
    "--threads", "$Vcpus"
  ) + $ExtraCommands
  $JobObj.taskGroups[0].taskSpec.runnables[0].container.commands = $BaseCmds
  $JobObj.allocationPolicy.location.allowedLocations = @("regions/$Region")
  $JobObj.allocationPolicy.instances[0].policy.machineType = $MachineType
  $JobObj.allocationPolicy.instances[0].policy.bootDisk.type = $BootDiskType

  $JobDir = Join-Path $RepoRoot "personal/cloud-jobs"
  New-Item -ItemType Directory -Force -Path $JobDir | Out-Null
  $RenderedJobPath = Join-Path $JobDir "batch-$RunId.json"
  # Write UTF-8 without BOM so gcloud batch jobs submit parses JSON cleanly in Windows PowerShell 5.1
  $JsonText = $JobObj | ConvertTo-Json -Depth 12
  [System.IO.File]::WriteAllText($RenderedJobPath, $JsonText, (New-Object System.Text.UTF8Encoding($false)))

  $JobName = "ububall-$RunId-$(Get-Date -Format 'MMdd-HHmm')"
  $TotalMatches = $Tasks * $MatchesPerTask
  $TotalVcpus = $EffParallelism * $Vcpus
  Write-Host "==> Submitting Cloud Batch Spot job '$JobName': $TotalMatches matches across $Tasks tasks ($EffParallelism concurrent VMs = $TotalVcpus Spot vCPUs on $MachineType / $BootDiskType)..." -ForegroundColor Cyan

  Invoke-GcloudStream -ArgsList @(
    "batch", "jobs", "submit", $JobName,
    "--project=$ProjectId",
    "--location=$Region",
    "--config=$RenderedJobPath"
  )

  Write-Host "==> Polling job '$JobName' every 20s (Ctrl+C safely detaches without cancelling the cloud job)..." -ForegroundColor Cyan
  while ($true) {
    Start-Sleep -Seconds 20
    $StatusJson = Invoke-GcloudJson -ArgsList @("batch", "jobs", "describe", $JobName, "--project=$ProjectId", "--location=$Region", "--format=json")
    $State = $StatusJson.status.state
    $Group0 = if ($StatusJson.status -and $StatusJson.status.taskGroups) { $StatusJson.status.taskGroups.'group0' } else { $null }
    $Counts = if ($Group0) { $Group0.counts } else { $null }
    $Succeeded = if ($Counts -and $Counts.SUCCEEDED) { $Counts.SUCCEEDED } else { 0 }
    $Running = if ($Counts -and $Counts.RUNNING) { $Counts.RUNNING } else { 0 }
    $Failed = if ($Counts -and $Counts.FAILED) { $Counts.FAILED } else { 0 }
    Write-Host ("  [{0}] state={1} | succeeded={2}/{3} | running={4} | failed={5}" -f (Get-Date -Format "HH:mm:ss"), $State, $Succeeded, $Tasks, $Running, $Failed)
    if ($State -eq "SUCCEEDED") { break }
    if ($State -in @("FAILED", "CANCELLED", "DELETION_IN_PROGRESS")) {
      throw "Cloud Batch job '$JobName' ended in state '$State'. Inspect logs: gcloud.cmd logging read ""labels.job_uid='$($StatusJson.uid)'"" --project=$ProjectId --limit=50"
    }
  }
}

New-Item -ItemType Directory -Force -Path $LocalShardDir | Out-Null
Write-Host "==> Downloading compressed shards & manifests from $GcsRunUri to $LocalShardDir..." -ForegroundColor Cyan
Invoke-GcloudStream -ArgsList @("storage", "cp", "$GcsRunUri/*", "$LocalShardDir/", "--project=$ProjectId")

$ZstFiles = @(Get-ChildItem -Path $LocalShardDir -Filter "*.bin.zst" -ErrorAction SilentlyContinue)
if ($ZstFiles.Count -gt 0) {
  if (Get-Command zstd -ErrorAction SilentlyContinue) {
    Write-Host "==> Decompressing $($ZstFiles.Count) .bin.zst shards locally via zstd CLI..." -ForegroundColor Cyan
    foreach ($zf in $ZstFiles) {
      $OutBin = $zf.FullName.Substring(0, $zf.FullName.Length - 4)
      & zstd -d -f -q $zf.FullName -o $OutBin
    }
  } else {
    Write-Host "==> Note: 'zstd' CLI not on PATH; train-nn.py will decompress .bin.zst via Python 'zstandard' package (run 'pip install zstandard' if not yet installed)." -ForegroundColor Yellow
  }
}

Write-Host "==> Shards ready in $LocalShardDir" -ForegroundColor Green

if ($TrainAfterDownload) {
  $OutWeightsPath = Join-Path $RepoRoot $OutWeights
  $ReportPath = Join-Path $RepoRoot "personal/nn-train-$RunId.json"
  Write-Host "==> Launching local RTX 4090 PyTorch bf16 training -> $OutWeightsPath..." -ForegroundColor Cyan
  & $PythonExe (Join-Path $RepoRoot "scripts/train-nn.py") `
    --shards "$LocalShardDir" `
    --hidden $HiddenDim `
    --epochs $Epochs `
    --batch-size $BatchSize `
    --out "$OutWeightsPath" `
    --report "$ReportPath"
  if ($LASTEXITCODE -ne 0) {
    throw "Local training failed with exit code $LASTEXITCODE."
  }
}
