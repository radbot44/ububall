[CmdletBinding()]
param(
    [string]$Destination,
    [switch]$DryRun,
    [switch]$InstallOnly,
    [switch]$Setup,
    [switch]$ResetMint,
    [string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'ubumint')
)
$ErrorActionPreference = 'Stop'
if ($ResetMint -and ($Setup -or $DryRun -or $InstallOnly)) { throw '-ResetMint requires deployment and cannot be combined with -Setup, -DryRun or -InstallOnly.' }
$source = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
$SettingsDirectory = [IO.Path]::GetFullPath($SettingsDirectory)
$manifestPath = Join-Path $SettingsDirectory 'installation.json'
$installation = $null
if (Test-Path -LiteralPath $manifestPath) {
    $installation = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
}
# The installed copy is an entry point too. Always install from the source
# checkout rather than treating the deployment directory as another source.
if (($installation -and $installation.destination -eq $source) -or (Split-Path $source -Leaf) -eq 'ubumint-cloudflare') {
    $sourceDirectory = $null
    if ($installation -and $installation.source) {
        $candidate = $installation.source
        if (Test-Path -LiteralPath (Join-Path $candidate 'install.ps1') -PathType Leaf) {
            $sourceDirectory = $candidate
        } elseif ((Split-Path $candidate -Leaf) -eq 'ubumint') {
            $renamed = Join-Path (Split-Path $candidate -Parent) 'ububall'
            if (Test-Path -LiteralPath (Join-Path $renamed 'install.ps1') -PathType Leaf) {
                $sourceDirectory = $renamed
            }
        } elseif ((Split-Path $candidate -Leaf) -eq 'ububall') {
            $legacy = Join-Path (Split-Path $candidate -Parent) 'ubumint'
            if (Test-Path -LiteralPath (Join-Path $legacy 'install.ps1') -PathType Leaf) {
                $sourceDirectory = $legacy
            }
        }
    }
    if (!$sourceDirectory) {
        $parent = Split-Path $source -Parent
        foreach ($name in @('ububall', 'ubumint')) {
            $candidate = Join-Path $parent $name
            if (Test-Path -LiteralPath (Join-Path $candidate 'install.ps1') -PathType Leaf) {
                $sourceDirectory = $candidate
                break
            }
        }
        if (!$sourceDirectory) {
            $sourceDirectory = Join-Path $parent 'ububall'
        }
    }
    $installer = Join-Path $sourceDirectory 'install.ps1'
    if ([IO.Path]::GetFullPath($installer) -eq $PSCommandPath -or !(Test-Path -LiteralPath $installer -PathType Leaf)) {
        throw "Source installer not found at $installer. Run install.ps1 from your ububall or ubumint source checkout."
    }
    $forward = @{}
    foreach ($entry in $PSBoundParameters.GetEnumerator()) { $forward[$entry.Key] = $entry.Value }
    if (!$forward.ContainsKey('Destination')) { $forward.Destination = $source }
    $forward.SettingsDirectory = $SettingsDirectory
    & $installer @forward
    return
}
if (!$Destination) {
    if ($installation -and $installation.destination) {
        $Destination = $installation.destination
    } else {
        $Destination = Join-Path (Split-Path $source -Parent) 'ubumint-cloudflare'
    }
}
$Destination = [IO.Path]::GetFullPath($Destination).TrimEnd('\')
if ($Destination -eq $source -or $Destination.StartsWith($source + '\', [StringComparison]::OrdinalIgnoreCase) -or $source.StartsWith($Destination + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The installation must be separate from the source checkout.'
}
$wranglerPath = [regex]::Escape($Destination + '\node_modules\')
$modulesPath = $Destination + '\node_modules\'
$busy = @(Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='esbuild.exe' OR Name='workerd.exe'" | Where-Object {
    ($_.CommandLine -and $_.CommandLine.Replace('/', '\') -match $wranglerPath) -or
    ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($modulesPath, [StringComparison]::OrdinalIgnoreCase))
})
if ($busy.Count) { throw "Wrangler is already using $Destination (process IDs: $($busy.ProcessId -join ', ')). Let that command finish or close its dev terminal, then retry. No installation files were changed." }
New-Item -ItemType Directory -Force -Path $SettingsDirectory | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $SettingsDirectory /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the settings directory.' }
# Copy only Git's source file list plus new deployment tooling before its first commit.
# Credentials, dependencies and runtime state are never copied from the source.
$files = @(& git -C $source ls-files | Where-Object { $_ -notlike 'mobile/*' -or $_ -in @('mobile/native-compat.json', 'mobile/ota-public-key.pem') })
if ($LASTEXITCODE -ne 0) { throw 'Could not list source files.' }
$files = @($files + @('install.ps1', 'deploy.ps1', 'update.ps1', 'LICENSE', 'TERMS_OF_SERVICE.md', 'PRIVACY_POLICY.md', 'scripts/deploy-config.cjs', 'scripts/ota-manifest.cjs', 'scripts/render-legal.cjs', 'test/deploy-config.test.cjs', 'mobile/native-compat.json', 'mobile/ota-public-key.pem') | Sort-Object -Unique)
$oldHashes = @{}
if (Test-Path -LiteralPath $manifestPath) {
    $previous = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($previous.destination -ne $Destination) { throw 'Settings belong to another installation. Use a separate -SettingsDirectory.' }
    foreach ($property in $previous.files.PSObject.Properties) { $oldHashes[$property.Name] = $property.Value }
}
$newHashes = @{}
$changed = @()
foreach ($file in $files) {
    $from = Join-Path $source $file
    if (!(Test-Path -LiteralPath $from -PathType Leaf)) { throw "Source file missing: $file" }
    $hash = (Get-FileHash -LiteralPath $from -Algorithm SHA256).Hash
    $newHashes[$file] = $hash
    $to = Join-Path $Destination $file
    if (!(Test-Path -LiteralPath $to)) { continue }
    $existing = (Get-FileHash -LiteralPath $to -Algorithm SHA256).Hash
    if ($existing -eq $hash) { continue }
    $changed += $file
    if ($file -in @('wrangler.jsonc', 'update.ps1') -or $oldHashes[$file] -eq $existing) { continue }
    $baseline = & git -C $Destination rev-parse "HEAD:$file" 2>$null
    if ($LASTEXITCODE -eq 0) {
        $blob = & git -C $Destination hash-object --path=$file $to
        if ($LASTEXITCODE -eq 0 -and $baseline -eq $blob) { continue }
    }
    throw "Separate edit in $file. Preserve or reconcile it before updating; nothing has been copied."
}
$removed = @($oldHashes.Keys | Where-Object { $_ -notin $newHashes.Keys })
foreach ($file in $removed) {
    $existing = Join-Path $Destination $file
    if (!(Test-Path -LiteralPath $existing -PathType Leaf)) { continue }
    $existingHash = (Get-FileHash -LiteralPath $existing -Algorithm SHA256).Hash
    if ($oldHashes[$file] -ne $existingHash) {
        $baseline = & git -C $Destination rev-parse "HEAD:$file" 2>$null
        if ($LASTEXITCODE -eq 0) {
            $blob = & git -C $Destination hash-object --path=$file $existing
            if ($LASTEXITCODE -ne 0 -or $baseline -ne $blob) {
                throw "Separate edit in removed file $file. Preserve or reconcile it before updating; nothing has been removed."
            }
        }
    }
}
$backup = Join-Path $SettingsDirectory ('backups\install-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
foreach ($file in $changed) {
    $saved = Join-Path $backup $file
    New-Item -ItemType Directory -Force -Path (Split-Path $saved -Parent) | Out-Null
    Copy-Item -LiteralPath (Join-Path $Destination $file) -Destination $saved
}
foreach ($file in $removed) {
    $existing = Join-Path $Destination $file
    if (Test-Path -LiteralPath $existing -PathType Leaf) {
        $saved = Join-Path $backup $file
        New-Item -ItemType Directory -Force -Path (Split-Path $saved -Parent) | Out-Null
        Move-Item -LiteralPath $existing -Destination $saved -Force
    }
}
$distPublic = Join-Path $Destination 'dist\public'
if (Test-Path -LiteralPath $distPublic) {
    Remove-Item -LiteralPath $distPublic -Recurse -Force
}
# Recover private settings before replacing the tracked Wrangler configuration.
if (!(Test-Path (Join-Path $SettingsDirectory 'settings.json')) -and
    ((Test-Path (Join-Path $Destination 'wrangler.local.jsonc')) -or (Test-Path (Join-Path $Destination 'wrangler.deploy.jsonc')))) {
    Push-Location $Destination
    try {
        & node (Join-Path $source 'scripts\deploy-config.cjs') recover $SettingsDirectory
        if ($LASTEXITCODE -ne 0) { throw 'Could not recover deployment settings. Installation stopped.' }
    } finally { Pop-Location }
}
foreach ($file in $files) {
    $to = Join-Path $Destination $file
    New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null
    Copy-Item -LiteralPath (Join-Path $source $file) -Destination $to -Force
}
@{ source = $source; destination = $Destination; files = $newHashes } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $manifestPath -Encoding UTF8
Write-Host "Installed into $Destination. Private settings: $SettingsDirectory"
if (!$InstallOnly) {
    & (Join-Path $Destination 'deploy.ps1') -DryRun:$DryRun -Setup:$Setup -ResetMint:$ResetMint -SettingsDirectory $SettingsDirectory
}
