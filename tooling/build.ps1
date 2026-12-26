# build.ps1 - Install dependencies and build DataMarten Runtime.
# Run from anywhere: powershell -File datamarten\tooling\build.ps1

$ErrorActionPreference = 'Stop'

& (Join-Path $PSScriptRoot "env.ps1")

$root = Split-Path -Parent $PSScriptRoot

Write-Host "Checking DataMarten dependency boundaries..."
& node (Join-Path $PSScriptRoot "check-deps.mjs")
if ($LASTEXITCODE -ne 0) { throw "dependency boundary check failed" }

Push-Location $root
try {
    & corepack pnpm install
    if ($LASTEXITCODE -ne 0) { throw "pnpm install failed" }
    & corepack pnpm build
    if ($LASTEXITCODE -ne 0) { throw "pnpm build failed" }
} finally {
    Pop-Location
}
