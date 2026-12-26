# env.ps1 - Prepare Node and pnpm for DataMarten Runtime.
# Uses a project-local portable Node so the system Node installation is untouched.

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$nodeVersion = 'v24.23.0'
$nodeDir = Join-Path $root ".toolchain\node-$nodeVersion-win-x64"
$nodeExe = Join-Path $nodeDir "node.exe"

if (-not (Test-Path $nodeExe)) {
    $zip = Join-Path $env:TEMP "node-$nodeVersion-win-x64.zip"
    Write-Host "Downloading Node $nodeVersion ..."
    Invoke-WebRequest -Uri "https://nodejs.org/dist/$nodeVersion/node-$nodeVersion-win-x64.zip" -OutFile $zip
    New-Item -ItemType Directory -Force -Path (Join-Path $root ".toolchain") | Out-Null
    Expand-Archive -Path $zip -DestinationPath (Join-Path $root ".toolchain") -Force
}

$env:PATH = "$nodeDir;$env:PATH"
Write-Host "Node: $(& $nodeExe -v)"

corepack prepare pnpm@11.28.5 --activate | Out-Null
Write-Host "pnpm: $(& corepack pnpm -v)"

# Use a fast npm mirror unless the caller overrides it.
if (-not $env:npm_config_registry) {
    $env:npm_config_registry = 'https://registry.npmmirror.com'
    Write-Host "npm registry: $env:npm_config_registry (override with npm_config_registry)"
}
