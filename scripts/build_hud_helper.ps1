[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectDir = Split-Path -Parent $PSScriptRoot
$source = Join-Path $projectDir 'src\windows_context_hud.cs'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $compiler)) {
    throw 'The .NET Framework C# compiler is required to build the Windows HUD.'
}

$stage = Join-Path $projectDir ('.hud-build.' + [Guid]::NewGuid().ToString('N'))
if (-not [IO.Path]::GetFullPath($stage).StartsWith([IO.Path]::GetFullPath($projectDir) + [IO.Path]::DirectorySeparatorChar)) {
    throw 'The build staging directory must stay inside the project.'
}
$outputDir = Join-Path $projectDir 'bin'
$frameworkDir = Split-Path -Parent $compiler
New-Item -ItemType Directory -Path $stage -Force | Out-Null
try {
    $executable = Join-Path $stage 'ContextHUDHelper.exe'
    & $compiler /nologo /target:winexe /platform:anycpu /optimize+ /utf8output "/out:$executable" `
        /reference:System.dll /reference:System.Core.dll /reference:System.Drawing.dll `
        /reference:System.Windows.Forms.dll /reference:System.Net.Http.dll `
        /reference:System.Web.Extensions.dll "/reference:$frameworkDir\WPF\UIAutomationClient.dll" `
        "/reference:$frameworkDir\WPF\UIAutomationTypes.dll" "/reference:$frameworkDir\WPF\WindowsBase.dll" $source
    if ($LASTEXITCODE -ne 0) { throw "C# compilation failed with exit code $LASTEXITCODE." }
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    Copy-Item -LiteralPath $executable -Destination (Join-Path $outputDir 'ContextHUDHelper.exe') -Force
    Write-Host "Built $(Join-Path $outputDir 'ContextHUDHelper.exe')"
}
finally {
    Remove-Item -LiteralPath $stage -Recurse -Force
}
