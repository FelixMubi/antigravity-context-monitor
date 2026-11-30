[CmdletBinding()]
param(
    [switch]$CheckOnly,
    [switch]$DryRun,
    [string]$PluginDir
)

$ErrorActionPreference = 'Stop'
$installer = Join-Path $PSScriptRoot 'scripts\install.mjs'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 22 or later is required. Install Node.js and reopen PowerShell.'
}
$installerArgs = @($installer)
if ($CheckOnly) { $installerArgs += '--check-only' }
if ($DryRun) { $installerArgs += '--dry-run' }
if ($PluginDir) { $installerArgs += @('--plugin-dir', $PluginDir) }
& node @installerArgs
if ($LASTEXITCODE -ne 0) { throw "Installation failed with exit code $LASTEXITCODE." }
