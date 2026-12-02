<#
.SYNOPSIS
  One-time idempotent Google Cloud setup for Ububall Custom Ballistic shard generation.
.DESCRIPTION
  Works cleanly in both Windows PowerShell 5.1 and PowerShell 7+:
  1. Verifies (or auto-links) an active Cloud Billing / $300 Free Trial account on the project.
  2. Enables Batch, Compute Engine, Artifact Registry, Cloud Build, Storage, and Logging APIs.
  3. Creates a regional Standard bucket in us-central1 (soft-delete=0, 3-day auto-delete on runs/).
  4. Creates an Artifact Registry Docker repository and binds Compute Engine VM service-account roles.
  5. Prints current regional Spot/Preemptible vCPU quotas.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [string]$BillingAccount = "",

  [string]$Region = "us-central1",

  [string]$BucketName = "",

  [string]$RepoName = "ububall-nn"
)

$ErrorActionPreference = "Stop"
if ($PSVersionTable.PSVersion.Major -ge 7) {
  $PSNativeCommandUseErrorActionPreference = $false
}

# Call gcloud.cmd rather than gcloud.ps1 with ErrorActionPreference=Continue so Windows PowerShell 5.1
# never converts normal gcloud stderr progress/warning text into terminating NativeCommandError exceptions.
$GcloudBin = if (Get-Command "gcloud.cmd" -ErrorAction SilentlyContinue) { "gcloud.cmd" } else { "gcloud" }

function Invoke-Gcloud {
  param(
    [Parameter(Mandatory = $true)]
    [string[]]$ArgsList,
    [switch]$AllowFailure,
    [switch]$QuietStderr
  )
  $PrevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    if ($QuietStderr) {
      $Out = & $GcloudBin @ArgsList 2>$null
    } else {
      $Out = & $GcloudBin @ArgsList 2>&1 | ForEach-Object { "$_" }
    }
    $Code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $PrevEap
  }
  if (-not $AllowFailure -and $Code -ne 0) {
    $Msg = ($Out -join "`n").Trim()
    throw "gcloud $($ArgsList -join ' ') failed (exit $Code):`n$Msg"
  }
  return [pscustomobject]@{
    ExitCode = $Code
    Output   = ($Out -join "`n").Trim()
    Lines    = @($Out)
  }
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if ([string]::IsNullOrWhiteSpace($BucketName)) {
  $BucketName = "$ProjectId-ububall-nn-shards"
}

Write-Host "==> Configuring gcloud project: $ProjectId ($Region)" -ForegroundColor Cyan
Invoke-Gcloud -ArgsList @("config", "set", "project", $ProjectId) | Out-Null

$ActiveAcct = (Invoke-Gcloud -ArgsList @("config", "get-value", "account") -QuietStderr).Output
Write-Host "    Active gcloud account: $ActiveAcct" -ForegroundColor Gray

Write-Host "==> Checking Cloud Billing link on project '$ProjectId'..." -ForegroundColor Cyan
$BillCheck = Invoke-Gcloud -ArgsList @("billing", "projects", "describe", $ProjectId, "--format=value(billingEnabled)") -AllowFailure -QuietStderr
if ($BillCheck.Output -ne "True") {
  if ([string]::IsNullOrWhiteSpace($BillingAccount)) {
    $AcctsRes = Invoke-Gcloud -ArgsList @("billing", "accounts", "list", "--filter=open=true", "--format=value(ACCOUNT_ID)") -AllowFailure -QuietStderr
    $OpenAccts = @($AcctsRes.Lines | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($OpenAccts.Count -eq 0) {
      throw @"
No active Cloud Billing account was found for Google account '$ActiveAcct'.
1. Make sure '$ActiveAcct' is the Google account where you activated your `$300 Free Trial (https://console.cloud.google.com/billing).
   If it's on another Google login, run: gcloud auth login
2. Or pass -BillingAccount '0X0X0X-0X0X0X-0X0X0X' explicitly after checking: gcloud billing accounts list
"@
    } elseif ($OpenAccts.Count -gt 1) {
      throw "Multiple open billing accounts found ($($OpenAccts -join ', ')). Re-run with -BillingAccount '<ACCOUNT_ID>'."
    }
    $BillingAccount = $OpenAccts[0].Trim()
  }
  Write-Host "==> Linking project '$ProjectId' to billing account '$BillingAccount'..." -ForegroundColor Yellow
  Invoke-Gcloud -ArgsList @("billing", "projects", "link", $ProjectId, "--billing-account=$BillingAccount") | Out-Null
  Write-Host "    Linked billing account '$BillingAccount' to '$ProjectId'." -ForegroundColor Green
} else {
  Write-Host "    Billing is already enabled on '$ProjectId'." -ForegroundColor Green
}

Write-Host "==> Enabling Batch, Compute Engine, Artifact Registry, Cloud Build, Storage, and Logging APIs..." -ForegroundColor Cyan
$EnableRes = Invoke-Gcloud -ArgsList @(
  "services", "enable",
  "batch.googleapis.com",
  "compute.googleapis.com",
  "artifactregistry.googleapis.com",
  "cloudbuild.googleapis.com",
  "storage.googleapis.com",
  "logging.googleapis.com",
  "--project=$ProjectId"
)
if ($EnableRes.Output) { Write-Host $EnableRes.Output -ForegroundColor Gray }

$BucketUri = "gs://$BucketName"
$LifecyclePath = Join-Path $RepoRoot "cloud/nn-batch/lifecycle-3d.json"
$BucketExists = (Invoke-Gcloud -ArgsList @("storage", "buckets", "describe", $BucketUri, "--project=$ProjectId", "--format=value(name)") -AllowFailure -QuietStderr).ExitCode -eq 0

if (-not $BucketExists) {
  Write-Host "==> Creating regional bucket $BucketUri in $Region (soft-delete=0, 3-day lifecycle on runs/)..." -ForegroundColor Cyan
  Invoke-Gcloud -ArgsList @(
    "storage", "buckets", "create", $BucketUri,
    "--project=$ProjectId",
    "--location=$Region",
    "--default-storage-class=STANDARD",
    "--uniform-bucket-level-access",
    "--public-access-prevention",
    "--soft-delete-duration=0",
    "--lifecycle-file=$LifecyclePath"
  ) | Out-Null
} else {
  Write-Host "==> Bucket $BucketUri already exists; refreshing 3-day lifecycle rule..." -ForegroundColor Green
  Invoke-Gcloud -ArgsList @(
    "storage", "buckets", "update", $BucketUri,
    "--project=$ProjectId",
    "--lifecycle-file=$LifecyclePath",
    "--soft-delete-duration=0"
  ) | Out-Null
}

$RepoExists = (Invoke-Gcloud -ArgsList @("artifacts", "repositories", "describe", $RepoName, "--project=$ProjectId", "--location=$Region", "--format=value(name)") -AllowFailure -QuietStderr).ExitCode -eq 0
if (-not $RepoExists) {
  Write-Host "==> Creating Artifact Registry Docker repository '$RepoName' in $Region..." -ForegroundColor Cyan
  Invoke-Gcloud -ArgsList @(
    "artifacts", "repositories", "create", $RepoName,
    "--project=$ProjectId",
    "--repository-format=docker",
    "--location=$Region",
    "--description=Ububall Custom Ballistic headless shard generator"
  ) | Out-Null
} else {
  Write-Host "==> Artifact Registry repository '$RepoName' already exists." -ForegroundColor Green
}

$ProjectNumber = (Invoke-Gcloud -ArgsList @("projects", "describe", $ProjectId, "--format=value(projectNumber)") -QuietStderr).Output
$ComputeSa = "$ProjectNumber-compute@developer.gserviceaccount.com"
Write-Host "==> Granting bucket & Artifact Registry roles to Batch VM service account ($ComputeSa)..." -ForegroundColor Cyan

Invoke-Gcloud -ArgsList @(
  "storage", "buckets", "add-iam-policy-binding", $BucketUri,
  "--member=serviceAccount:$ComputeSa",
  "--role=roles/storage.objectAdmin"
) -QuietStderr | Out-Null

foreach ($Role in @("roles/artifactregistry.reader", "roles/logging.logWriter", "roles/batch.agentReporter")) {
  Invoke-Gcloud -ArgsList @(
    "projects", "add-iam-policy-binding", $ProjectId,
    "--member=serviceAccount:$ComputeSa",
    "--role=$Role",
    "--condition=None"
  ) -QuietStderr | Out-Null
}

Write-Host "==> Checking Compute Engine vCPU & Spot quotas in $Region..." -ForegroundColor Cyan
$QuotaRes = Invoke-Gcloud -ArgsList @(
  "compute", "regions", "describe", $Region,
  "--project=$ProjectId",
  "--flatten=quotas[]",
  "--format=table(quotas.metric,quotas.limit,quotas.usage)"
) -AllowFailure -QuietStderr
$QuotaRes.Lines | Select-String -Pattern "METRIC|^CPUS|PREEMPTIBLE_CPUS|C4A_CPUS|C4_CPUS" | ForEach-Object { Write-Host "    $($_.Line)" }

Write-Host "`nSetup complete for '$ProjectId'!" -ForegroundColor Green
Write-Host "Tip: Set a `$5-`$10 Budget Alert in Console -> Billing -> Budgets & alerts, then run scripts/cloud-nn-run.ps1." -ForegroundColor Green
