#requires -Version 7.2
[CmdletBinding()]
param([switch]$CheckOnly)

# Build a clean export so uncommitted work can neither mask a failure nor be pushed.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$root = Split-Path $PSScriptRoot -Parent
$npm = if ($IsWindows) { 'npm.cmd' } else { 'npm' }
$originalPath = $env:PATH
$originalCI = $env:CI
Push-Location $root
try {
    if ((git branch --show-current) -ne 'main') { throw 'Run from main only.' }
    $sha = git rev-parse --verify HEAD
    if ($LASTEXITCODE -or $sha -notmatch '^[0-9a-f]{40}$') { throw 'Missing local main.' }
    if (!$CheckOnly) {
        git fetch --no-tags origin refs/heads/main
        if ($LASTEXITCODE) { throw 'Cannot check origin/main.' }
        git merge-base --is-ancestor FETCH_HEAD $sha
        if ($LASTEXITCODE) { throw 'Integrate origin/main first.' }
    }
    $env:CI = 'true'
    if (Test-Path '.dotnet/dotnet.exe') { $env:PATH = (Resolve-Path .dotnet).Path + [IO.Path]::PathSeparator + $env:PATH }
    $scratch = [IO.Path]::GetFullPath((Join-Path $root '.local'))
    $id = 'preflight-' + [Guid]::NewGuid().ToString('N')
    $work = Join-Path $scratch $id
    New-Item -ItemType Directory -Path $work | Out-Null
    try {
        Write-Host "Testing committed main $sha"
        git archive --format=zip -0 --output="$work/source.zip" $sha
        if ($LASTEXITCODE) { throw 'Cannot export HEAD.' }
        [IO.Compression.ZipFile]::ExtractToDirectory("$work/source.zip", $work, [Text.Encoding]::UTF8)
        Push-Location $work
        try {
            $python = if ($IsWindows) { 'python' } else { 'python3' }
            & $python -B infra/demo/test_receive.py
            if ($LASTEXITCODE) { throw 'Deployment safety tests failed.' }
            foreach ($app in 'apps/web','apps/mobile') {
                & $npm --prefix $app ci --no-audit --no-fund --prefer-offline --replace-registry-host=always --registry=https://registry.npmjs.org
                if ($LASTEXITCODE) { throw "Install failed for $app." }
            }
            $domain = 'server/LexDesk.Services/Business/domain.js'
            $source = (Get-Content -LiteralPath $domain -Raw).Replace("`r`n","`n")
            node scripts/build-domain.mjs
            if ($LASTEXITCODE -or (Get-Content -LiteralPath $domain -Raw).Replace("`r`n","`n") -cne $source) { throw 'Regenerate and commit domain.js.' }
            & (Get-Process -Id $PID).Path -NoProfile -File scripts/test-all.ps1 -Quick
            if ($LASTEXITCODE) { throw 'Local checks failed. Push cancelled.' }
        } finally { Pop-Location }
    } finally {
        $target = (Resolve-Path -LiteralPath $work).Path
        if ((Split-Path $target -Parent) -eq $scratch -and (Split-Path $target -Leaf) -eq $id -and
            !(Get-Item -LiteralPath $target).LinkType) {
            Remove-Item -LiteralPath $target -Recurse -Force
        }
    }
    if (!$CheckOnly) {
        if ((git branch --show-current) -ne 'main' -or (git rev-parse HEAD) -ne $sha) { throw 'Local branch changed during checks.' }
        git push origin "$($sha):refs/heads/main"
        if ($LASTEXITCODE) { throw 'Push failed.' }
    }
} finally {
    $env:PATH = $originalPath
    $env:CI = $originalCI
    Pop-Location
}
