#requires -Version 7.2
param(
    [string]$BrowserExecutable,
    [switch]$UseBuiltImages,
    [switch]$Quick
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$root = Split-Path $PSScriptRoot -Parent
$npm = if ($IsWindows) { 'npm.cmd' } else { 'npm' }
$shell = (Get-Process -Id $PID).Path
if (!$Quick) {
    if (!$BrowserExecutable) {
        $BrowserExecutable = if ($IsWindows) { "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" }
                             else { (Get-Command google-chrome -CommandType Application -ErrorAction Stop).Source }
    }
    $browser = (Resolve-Path -LiteralPath $BrowserExecutable).Path
}
$report = Join-Path $root ('.local/test-runs/' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
$results = [Collections.Generic.List[object]]::new()

function Save-StageResult($Name, $Code, $Started, $Ended) {
    $log = Join-Path $report "$Name.log"
    $passed = $skipped = 0
    foreach ($line in (Get-Content -LiteralPath $log)) {
        if ($line -match '^(?:ℹ|#) pass (\d+)') { $passed += [int]$Matches[1] }
        if ($line -match '^(?:ℹ|#) (?:skipped|cancelled|todo) (\d+)') { $skipped += [int]$Matches[1] }
        if ($line -match '^Ran (\d+) tests? in ' -and $Code -eq 0) { $passed += [int]$Matches[1] }
    }
    $hasTests = $Name -notin 'images','web','h5','weixin','api'
    $success = $Code -eq 0 -and $skipped -eq 0 -and (!$hasTests -or $passed -gt 0)
    $results.Add([pscustomobject]@{
        stage=$Name; success=$success; passed=$passed; skipped=$skipped
        seconds=[math]::Round(($Ended - $Started).TotalSeconds,1); log="$Name.log"
    })
    $results | ConvertTo-Json -AsArray | Set-Content -LiteralPath "$report/results.json"
    if ($success -and !$hasTests) { Write-Host "PASS $Name build" }
    elseif ($success) { Write-Host "PASS $Name ($passed tests)" }
    else {
        Write-Warning "FAIL $Name - see $log"
        Get-Content -LiteralPath $log -Tail 50 | ForEach-Object { Write-Host "[$Name] $_" }
    }
}

function Invoke-TestStage([string]$Name, [scriptblock]$Action) {
    $start = Get-Date
    $log = Join-Path $report "$Name.log"
    Write-Host "Running $Name"
    try {
        & $Action *> $log
        $code = $LASTEXITCODE
    } catch {
        $_ | Out-String | Add-Content -LiteralPath $log
        $code = 1
    }
    Save-StageResult $Name $code $start (Get-Date)
}

Push-Location $root
$old = @{}
foreach ($name in 'CHROME_BIN','LEXDESK_WEB_DIST','LEXDESK_MOBILE_DIST','UNI_OUTPUT_DIR') {
    $old[$name] = [Environment]::GetEnvironmentVariable($name)
}
try {
    New-Item -ItemType Directory -Path $report | Out-Null
    Write-Host "Reports in $report"
    $env:CHROME_BIN = $browser
    $env:LEXDESK_WEB_DIST = Join-Path $root '.local/qa-web'
    $env:LEXDESK_MOBILE_DIST = Join-Path $root '.local/qa-h5'
    $compose = @('compose','--env-file','.local/postgres.env','-f','infra/compose.yaml')
    if (!$Quick -and !$UseBuiltImages) {
        Invoke-TestStage images { docker @compose build intake-flow form-designer document-converter }
        if (!$results[-1].success) { throw 'Docker build failed.' }
    }
    Invoke-TestStage unit {
        node --test tests/pro-demo.test.mjs tests/single-firm.test.mjs tests/office-calculators.test.mjs tests/dictionaries.test.mjs tests/approval-journey.test.mjs tests/case-timeline.test.mjs apps/mobile/tests/*.test.mjs
    }
    Invoke-TestStage web { & $npm --prefix apps/web run build -- --outDir $env:LEXDESK_WEB_DIST --emptyOutDir }
    Invoke-TestStage h5 {
        $env:UNI_OUTPUT_DIR = $env:LEXDESK_MOBILE_DIST
        & $npm --prefix apps/mobile run build:h5
    }
    Invoke-TestStage weixin {
        $env:UNI_OUTPUT_DIR = Join-Path $root '.local/qa-mp'
        & $npm --prefix apps/mobile run build:mp-weixin
    }
    if ($Quick) {
        Invoke-TestStage api { dotnet build server/LexDesk.sln --configuration Release --nologo }
        if ($results.Count -ne 5 -or $results.success -contains $false) { throw "Preflight failed. See $report/results.json" }
        Write-Host 'Local preflight passed.'
        return
    }
    Invoke-TestStage pdf {
        docker @compose run --rm -T --no-deps -v "$root/tests:/qa:ro" -e PYTHONPATH=/app document-converter /usr/bin/python3 /qa/pdf-to-word.test.py -v
        if ($LASTEXITCODE) { throw 'PDF conversion tests failed.' }
        docker @compose run --rm -T --no-deps -v "$root/tests:/qa:ro" -e PYTHONPATH=/app document-converter /usr/bin/python3 /qa/converter-reaping.py -v
    }
    Invoke-TestStage widgets { node tests/browser-fixtures.mjs }

    # A changed converter image must be recreated once, before two suites try to replace it.
    docker @compose up -d --no-build --wait minio conversion-gateway *> "$report/shared-services.log"
    if ($LASTEXITCODE) {
        Get-Content -LiteralPath "$report/shared-services.log" -Tail 30 | ForEach-Object { Write-Host "[shared] $_" }
        throw "Shared test service startup failed. See $report/shared-services.log"
    }

    # Each suite has a private API address, database, storage bucket and build directory.
    # Use separate processes to isolate environment variables, including temporary passwords.
    'business','system','config','opinions','forms' | ForEach-Object -Parallel {
        $name = $_
        $flags = @{business='-CoreOnly'; system='-System'; opinions='-Opinions'; forms='-FormsOnly'}
        $arguments = @('-NoProfile','-File',"$using:root/scripts/test-config.ps1",'-UseBuiltImages','-SharedServicesReady','-BrowserExecutable',$using:browser)
        if ($flags[$name]) { $arguments += $flags[$name] }
        $start = Get-Date
        Write-Host "Running $name"
        & $using:shell @arguments *> "$using:report/$name.log"
        [pscustomobject]@{name=$name; code=$LASTEXITCODE; start=$start; end=(Get-Date)}
    } -ThrottleLimit 2 | ForEach-Object {
        Save-StageResult $_.name $_.code $_.start $_.end
    }
    # The converter has one slot. Keep both ten-user bursts intact, but run them
    # independently of each other and of the suites checking individual requests.
    Invoke-TestStage concurrency {
        & $shell -NoProfile -File "$root/scripts/test-config.ps1" -UseBuiltImages -SharedServicesReady -Concurrency -BrowserExecutable $browser
    }
    Invoke-TestStage mobile {
        & $shell -NoProfile -File "$root/scripts/test-config.ps1" -UseBuiltImages -SharedServicesReady -Mobile -BrowserExecutable $browser
    }
    $results | Format-Table
    if ($results.Count -ne (13 + [int](!$UseBuiltImages)) -or $results.success -contains $false) {
        throw "Incomplete or failed checks. See $report/results.json"
    }
    Write-Host "All stages passed. Tests passed: $(($results.passed | Measure-Object -Sum).Sum)"
} finally {
    foreach ($name in $old.Keys) { [Environment]::SetEnvironmentVariable($name,$old[$name]) }
    Pop-Location
}
