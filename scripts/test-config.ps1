param([switch]$Business, [string]$BrowserExecutable, [switch]$Opinions, [switch]$System, [switch]$FormsOnly, [switch]$CoreOnly, [switch]$Concurrency, [switch]$Mobile, [switch]$UseBuiltImages, [switch]$SharedServicesReady)
if (@($Opinions, $System, $FormsOnly, $CoreOnly, $Concurrency, $Mobile).Where({ $_ }).Count -gt 1) { throw 'Choose one test suite.' }
if ($Opinions -or $System -or $FormsOnly -or $CoreOnly -or $Concurrency -or $Mobile) { $Business = $true }
$ErrorActionPreference = 'Stop'
$suite = if ($Mobile) {'mobile'} elseif ($Concurrency) {'concurrency'} elseif ($System) {'system'} elseif ($FormsOnly) {'forms'} elseif ($Opinions) {'opinions'} elseif ($Business) { 'business' } else { 'config' }
# Keep the development API on 127.0.0.1 running. Each suite owns a separate loopback endpoint.
$address = @{config='127.0.0.2';business='127.0.0.3';opinions='127.0.0.4';system='127.0.0.5';forms='127.0.0.6';concurrency='127.0.0.7';mobile='127.0.0.8'}[$suite]
if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
    Where-Object { $_.Port -eq 5177 -and $_.Address.ToString() -in @($address,'0.0.0.0','::') }) {
    throw "Test endpoint ${address}:5177 already in use."
}
function Test-ApiListener {
    if ($api.HasExited) { return $false }
    if ($IsWindows) {
        return [bool](Get-NetTCPConnection -LocalAddress $address -LocalPort 5177 -State Listen -OwningProcess $api.Id -ErrorAction SilentlyContinue)
    }
    # Keep the same owner check on Linux. Never run write tests against another process.
    $listeners = ss -H -ltnp 'sport = :5177'
    if ($LASTEXITCODE) { throw 'Cannot inspect the test listener with ss.' }
    $pattern = '\s' + [regex]::Escape($address) + ':5177\s+.*\bpid=' + $api.Id + ','
    return [bool]($listeners -match $pattern)
}
function Start-TestApi([string]$Label) {
    $options = @{ FilePath=$sdk; ArgumentList=@($dll,'--urls',$env:LEXDESK_URL)
        RedirectStandardOutput=".local/$suite-$Label.log"; RedirectStandardError=".local/$suite-$Label-error.log" }
    if ($IsWindows) { $options.WindowStyle='Hidden' }
    Start-Process @options -PassThru
}
Push-Location (Split-Path $PSScriptRoot -Parent)
$dbName = 'lexdesk_test_' + [guid]::NewGuid().ToString('N')
$created = $false
$api = $null
$formName = $workerName = $null
$names = @('Storage__SecretKey','Storage__Bucket','Forms__Token','Forms__Url','LEXDESK_BROWSER','ConnectionStrings__Redis','ConnectionStrings__RabbitMQ','Messaging__Queue','ConnectionStrings__LexDesk','DOTNET_ENVIRONMENT','LEXDESK_SEED_A','LEXDESK_SEED_B','LEXDESK_CONFIG_TEST_A','LEXDESK_CONFIG_TEST_B','LEXDESK_URL')
$original = @{}
$names += @('LEXDESK_TEST_PASSWORD','LEXDESK_TEST_USER','LEXDESK_TEST_TEAM','LEXDESK_EXPECT_DB','LEXDESK_MOBILE_DIST')
foreach ($name in $names) { $original[$name] = [Environment]::GetEnvironmentVariable($name) }
try {
    $sdk = if (Test-Path '.dotnet/dotnet.exe') { (Resolve-Path '.dotnet/dotnet.exe').Path } else { 'dotnet' }
    $compose = @('compose','--env-file','.local/postgres.env','-f','infra/compose.yaml')
    & $sdk build server/LexDesk.sln --artifacts-path ".local/$suite-test-build" --nologo
    if ($LASTEXITCODE) { throw 'Build failed.' }
    $dll = ".local/$suite-test-build/bin/LexDesk.Api/debug/LexDesk.Api.dll"
    docker @compose exec -T database createdb -U lexdesk $dbName
    if ($LASTEXITCODE) { throw 'Unable to create isolated database.' }
    $created = $true
    if ($Business) {
        $migrations = Get-ChildItem server/LexDesk.Repositories/Data/Migrations/*.sql | Sort-Object Name
        $upgrade = @('BEGIN;', 'CREATE SCHEMA upgrade_test;', 'SET LOCAL search_path TO upgrade_test,public;')
        foreach ($migration in $migrations) {
            if ($migration.Name.StartsWith('008_')) { $upgrade += Get-Content tests/legacy-ledger-fixture.sql -Raw }
            $upgrade += Get-Content -LiteralPath $migration.FullName -Raw
        }
        $upgrade += Get-Content tests/verify-ledger-upgrade.sql -Raw
        $upgrade += 'ROLLBACK;'
        ($upgrade -join [Environment]::NewLine) | docker @compose exec -T database psql -X -v ON_ERROR_STOP=1 -q -U lexdesk -d $dbName | Out-Null
        if ($LASTEXITCODE) { throw 'Historical ledger upgrade verification failed.' }
    }
    $settings = Get-Content -LiteralPath .local/postgres.env -Raw | ConvertFrom-StringData
    $env:Storage__SecretKey = if ($settings.LEXDESK_MINIO_PASSWORD) { $settings.LEXDESK_MINIO_PASSWORD } else { $settings.LEXDESK_DB_PASSWORD }
    $env:Storage__Bucket = $dbName.Replace('_','-')
    if (!$SharedServicesReady) {
        docker @compose up -d --wait minio
        if ($LASTEXITCODE) { throw 'MinIO startup failed.' }
        if ($Business) {
            if ($UseBuiltImages) { docker @compose up -d --no-build --wait conversion-gateway }
            else { docker @compose up -d --build --wait conversion-gateway }
            if ($LASTEXITCODE) { throw 'Document rendering service startup failed.' }
        }
    }
    $env:ConnectionStrings__LexDesk = "Host=127.0.0.1;Port=15439;Database=$dbName;Username=lexdesk;Password=$($settings.LEXDESK_DB_PASSWORD);Timeout=3"
    if ($Business) {
        $env:ConnectionStrings__Redis = "127.0.0.1:16389,password=$($settings.LEXDESK_DB_PASSWORD)"
        $env:ConnectionStrings__RabbitMQ = "amqp://lexdesk:$([uri]::EscapeDataString($settings.LEXDESK_DB_PASSWORD))@127.0.0.1:15689/"
        $env:Messaging__Queue = "lexdesk.test.$dbName"
    }
    $env:DOTNET_ENVIRONMENT = 'Development'
    $env:LEXDESK_SEED_A = [guid]::NewGuid().ToString('N')
    $env:LEXDESK_SEED_B = [guid]::NewGuid().ToString('N')
    $env:LEXDESK_CONFIG_TEST_A = $env:LEXDESK_SEED_A
    $env:LEXDESK_CONFIG_TEST_B = $env:LEXDESK_SEED_B
    foreach ($command in @('migrate','seed-dev','migrate','seed-dev')) {
        & $sdk $dll $command
        if ($LASTEXITCODE) {throw "$command failed."}
    }
    if ($Business) {
        $serviceDatabases = @($dbName, "${dbName}_workflow", "${dbName}_forms")
        & ./scripts/initialize-service-databases.ps1 @serviceDatabases
        & ./scripts/initialize-service-databases.ps1 @serviceDatabases
        $splitReady = docker @compose exec -T database psql -XAt -U lexdesk -d $dbName -c "SELECT count(*) FROM public.ld_service_split WHERE workflow_database='${dbName}_workflow' AND form_database='${dbName}_forms' AND to_regnamespace('legacy_service_storage') IS NULL"
        if ($LASTEXITCODE -or $splitReady -ne '1') { throw 'Repeated startup did not preserve the split without an archive schema.' }
        if ($UseBuiltImages) { docker image inspect lexdesk-dev-intake-flow lexdesk-dev-form-designer | Out-Null }
        else { docker @compose build intake-flow form-designer }
        if ($LASTEXITCODE) { throw 'Approval service build failed.' }
        $env:Forms__Token = [Guid]::NewGuid().ToString('N')
        $formName = "forms-$dbName"
        docker @compose run -d --no-deps --name $formName -p '127.0.0.1::8080' -e "PGDATABASE=${dbName}_forms" -e "FORM_TOKEN=$env:Forms__Token" form-designer
        if ($LASTEXITCODE) { throw 'Isolated form service startup failed.' }
        $endpoint = docker port $formName 8080/tcp
        $env:Forms__Url = "http://$endpoint/"
        $workerName = "flow-$dbName"
        docker @compose run -d --no-deps --name $workerName -e "FLOW_ENGINE_JDBC_URL=jdbc:postgresql://database:5432/${dbName}_workflow" -e "FLOW_JDBC_URL=jdbc:postgresql://database:5432/$dbName" intake-flow
        if ($LASTEXITCODE) { throw 'Isolated approval service startup failed.' }
    }
    $env:LEXDESK_URL = "http://${address}:5177"
    $api = Start-TestApi 'test'
    $ready = $false
    for ($i=0; $i -lt 30; $i++) {
        if ($api.HasExited) {throw 'Test API exited.'}
        try {
            $ready = (Invoke-RestMethod "$env:LEXDESK_URL/api/health/ready" -TimeoutSec 2).database -eq 'connected'
            if ($ready) { break }
        } catch {}
        Start-Sleep -Milliseconds 300
    }
    if (!$ready -or !(Test-ApiListener)) {
        throw 'The isolated test API is not listening on port 5177. Refusing to run against another instance.'
    }
    if ($BrowserExecutable) { $env:LEXDESK_BROWSER = (Resolve-Path -LiteralPath $BrowserExecutable).Path }
    if ($Mobile) {
        Get-Content tests/legacy-refund-fixture.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Legacy refund fixture failed.' }
        node --test tests/mobile-workflows.test.mjs
        if ($LASTEXITCODE) { throw 'Mobile workflow tests failed.' }
        Get-Content tests/verify-mobile.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Mobile workflow persistence verification failed.' }
        Write-Output 'Verified concurrent mobile decisions, completed commands and 15 distinct stamps in PostgreSQL.'
        return
    }
    if ($Concurrency) {
        Get-Content tests/legacy-refund-fixture.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Legacy refund fixture failed.' }
        Get-Content tests/intake-deadlock-fixture.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Intake rollback fixture failed.' }
        Get-Content tests/slow-countersign-fixture.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Slow countersignature fixture failed.' }
        node --test tests/concurrent-workflows.test.mjs
        if ($LASTEXITCODE) { throw 'Concurrent workflow verification failed.' }
        Get-Content tests/verify-concurrency.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Concurrent posting verification failed.' }
        node --test tests/numbering-concurrency.test.mjs
        if ($LASTEXITCODE) { throw 'Concurrent number allocation verification failed.' }
        Write-Output 'Verified concurrent signatures, stamps, decisions, command completion and payments in PostgreSQL.'
        return
    }
    if ($System) {
        $env:LEXDESK_TEST_PASSWORD = $env:LEXDESK_SEED_A
        $env:LEXDESK_TEST_USER = 'admin'
        $env:LEXDESK_TEST_TEAM = '民商事团队'
        $env:LEXDESK_EXPECT_DB = 'online'
        node --test --test-concurrency=1 tests/health.test.mjs tests/auth.test.mjs tests/system-api.test.mjs
        if ($LASTEXITCODE) { throw 'System tests failed.' }
        if ($BrowserExecutable) {
            node --test tests/firm-profile-browser.mjs
            if ($LASTEXITCODE) { throw 'Firm profile browser test failed.' }
        }
        # Simulate a lost database only for this disposable API. Leave the shared DB online.
        $api.Kill()
        $api.WaitForExit()
        $env:LEXDESK_EXPECT_DB = 'offline'
        $env:ConnectionStrings__LexDesk = "Host=127.0.0.1;Port=1;Database=$dbName;Username=offline;Timeout=1"
        $api = Start-TestApi 'offline'
        for ($i=0; $i -lt 30; $i++) {
            if ($api.HasExited) { throw 'Offline test API exited.' }
            if (Test-ApiListener) { break }
            Start-Sleep -Milliseconds 300
        }
        if ($i -eq 30) { throw 'Offline test API did not start.' }
        Write-Output 'Database offline'
        node --test tests/health.test.mjs
        if ($LASTEXITCODE) { throw 'Offline health checks failed.' }
        return
    }
    if ($Opinions) {
        node --test --test-concurrency=1 tests/opinions.test.mjs tests/single-firm-api.test.mjs
        if ($LASTEXITCODE) { throw 'Contract opinion tests failed.' }
        if ($BrowserExecutable) {
            node --test tests/system-browser.test.mjs
            if ($LASTEXITCODE) { throw 'Desktop or mobile login verification failed.' }
        }
        return
    }
    if (!$Business) {
        node --test tests/config.test.mjs
        if ($LASTEXITCODE) {throw 'Configuration integration tests failed.'}
        return
    }
    if (!$FormsOnly) {
        # Fail exactly one OA commit after the engine has committed. PostgreSQL sequences survive rollback.
        Get-Content tests/engine-replay-fixture.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Unable to install isolated replay fixture.' }
        node --test tests/business.test.mjs
        if ($LASTEXITCODE) {throw 'Business integration tests failed.'}
        # Check the OA projections against independent snapshots of the engine tables.
        $verify = @()
        foreach ($table in @('act_hi_procinst','act_hi_taskinst')) {
            $key = if ($table -eq 'act_hi_procinst') { 'proc_inst_id_' } else { 'id_' }
            $verify += "CREATE TEMP TABLE $table ($key text, end_time_ timestamp); COPY $table FROM STDIN;"
            $verify += docker @compose exec -T database psql -XqAt -U lexdesk -d "${dbName}_workflow" -c "COPY (SELECT $key,end_time_ FROM $table) TO STDOUT"
            if ($LASTEXITCODE) { throw 'Independent engine verification failed.' }
            $verify += '\.'
        }
        $verify += Get-Content tests/verify-business-tables.sql -Raw
        ($verify -join [Environment]::NewLine) | docker @compose exec -T database psql -X -v ON_ERROR_STOP=1 -q -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Relational ledger verification failed.' }
        $testAccount = (docker @compose exec -T database psql -U lexdesk -d $dbName -Atc "select id from app_user where username='admin'").Trim()
        $entries = docker @compose exec -T -e "REDISCLI_AUTH=$($settings.LEXDESK_DB_PASSWORD)" cache redis-cli --scan --pattern "lexdesk:oa:projection:*:*:${testAccount}:*"
        if (!$entries) {throw 'Redis did not cache the verified workspace.'}
        node --test tests/projects.test.mjs
        if ($LASTEXITCODE) {throw 'Project workflow integration tests failed.'}
        Get-Content tests/verify-projects.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) {throw 'Project persistence verification failed.'}
        if ($BrowserExecutable) {
            node --test tests/business-browser.test.mjs
            if ($LASTEXITCODE) {throw 'Browser integration test failed.'}
        }
    }
    if (!$CoreOnly) {
        if ($BrowserExecutable) {
            node --test tests/settings-browser.test.mjs
            if ($LASTEXITCODE) {throw 'Settings browser verification failed.'}
        }
        node --test tests/application-forms.test.mjs
        if ($LASTEXITCODE) {throw 'Configurable application integration test failed.'}
        Get-Content tests/verify-form-versions.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) {throw 'Application version linkage verification failed.'}
        node --test tests/soft-deletion.test.mjs
        if ($LASTEXITCODE) {throw 'Soft deletion integration tests failed.'}
        $fieldVersions = docker @compose exec -T database psql -XAt -U lexdesk -d "${dbName}_forms" -c "SELECT count(*) FROM wf_form_field f JOIN wf_form_component c ON c.code=f.component_code WHERE form_name='采购单' AND field_key='reason' AND ((version=1 AND field_label='采购事由') OR (version=2 AND field_label='采购说明 V2') OR (version IS NULL AND field_label='采购说明 V2'))"
        if ($LASTEXITCODE -or $fieldVersions -ne '3') {throw 'Missing draft or published field definitions.'}
        $editions = docker @compose exec -T database psql -XAt -U lexdesk -d "${dbName}_forms" -c 'SELECT count(*) FROM wf_form_version'
        if ($LASTEXITCODE -or [int]$editions -lt 2) {throw 'Independent form catalog did not persist both editions.'}
    }
    $oaCount = docker @compose exec -T database psql -XAt -U lexdesk -d $dbName -c 'SELECT count(*) FROM wf_intake_action; SELECT count(*) FROM wf_intake_instance'
    if ($LASTEXITCODE) {throw 'Cannot count OA actions.'}
    $engineCount = docker @compose exec -T database psql -XAt -U lexdesk -d "${dbName}_workflow" -c 'SELECT count(*) FROM ld_command_result; SELECT count(*) FROM act_hi_procinst'
    if ($LASTEXITCODE -or $oaCount.Count -ne 2 -or ($oaCount -join ',') -ne ($engineCount -join ',')) {throw 'Engine replay duplicated an instance or an action.'}
} finally {
    if ($api -and !$api.HasExited) { $api.Kill(); $api.WaitForExit() }
    if ($Business -and $env:Messaging__Queue -eq "lexdesk.test.$dbName") {
        docker @compose exec -T broker rabbitmqctl delete_queue $env:Messaging__Queue | Out-Null
    }
    if ($formName) { docker rm -f $formName | Out-Null }
    if ($workerName) { docker rm -f $workerName | Out-Null }
    if ($created -and $Business) {
        foreach ($suffix in @('_forms','_workflow')) { docker @compose exec -T database dropdb -U lexdesk --if-exists --force "$dbName$suffix" }
    }
    if ($created) { docker @compose exec -T database dropdb -U lexdesk --force $dbName }
    if ($created -and $env:Storage__Bucket -eq $dbName.Replace('_','-') -and $env:Storage__Bucket -match '^lexdesk-test-[0-9a-f]{32}$') {
        docker @compose exec -T minio sh -ec 'mc alias set teststore http://localhost:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null; if mc stat "teststore/$1" >/dev/null 2>&1; then mc rb --force "teststore/$1"; fi' sh $env:Storage__Bucket | Out-Null
    }
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$original[$name]) }
    Pop-Location
}
