param([switch]$Business, [string]$BrowserExecutable)
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
$dbName = 'lexdesk_test_' + [guid]::NewGuid().ToString('N')
$created = $false
$api = $null
$suite = if ($Business) { 'business' } else { 'config' }
$names = @('Storage__SecretKey','Storage__Bucket','Forms__Token','Forms__Url','LEXDESK_BROWSER','ConnectionStrings__Redis','ConnectionStrings__RabbitMQ','Messaging__Queue','ConnectionStrings__LexDesk','DOTNET_ENVIRONMENT','LEXDESK_SEED_A','LEXDESK_SEED_B','LEXDESK_CONFIG_TEST_A','LEXDESK_CONFIG_TEST_B','LEXDESK_URL')
$original = @{}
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
    docker @compose up -d --wait minio
    if ($LASTEXITCODE) { throw 'MinIO startup failed.' }
    if ($Business) {
        docker @compose up -d --build --wait conversion-gateway
        if ($LASTEXITCODE) { throw 'Document rendering service startup failed.' }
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
        docker @compose build intake-flow form-designer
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
    $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    $probe.Start()
    $env:LEXDESK_URL = "http://127.0.0.1:$($probe.LocalEndpoint.Port)"
    $probe.Stop()
    $api = Start-Process $sdk -ArgumentList $dll,'--urls',$env:LEXDESK_URL -WindowStyle Hidden -PassThru -RedirectStandardOutput ".local/$suite-test.log" -RedirectStandardError ".local/$suite-test-error.log"
    for ($i=0; $i -lt 30; $i++) {
        if ($api.HasExited) {throw 'Test API exited.'}
        try { Invoke-RestMethod "$env:LEXDESK_URL/api/health/ready" -TimeoutSec 2 | Out-Null; break } catch {Start-Sleep -Milliseconds 300}
    }
    if ($Business) {
        # Fail exactly one OA commit after the engine has committed. PostgreSQL sequences survive rollback.
        Get-Content tests/engine-replay-fixture.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) { throw 'Unable to install isolated replay fixture.' }
    }
    node --test "tests/$suite.test.mjs"
    if ($LASTEXITCODE) {throw "$suite integration tests failed."}
    if ($Business) {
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
        $entries = docker @compose exec -T -e "REDISCLI_AUTH=$($settings.LEXDESK_DB_PASSWORD)" cache redis-cli --scan --pattern "lexdesk:oa:v3:*:${testAccount}:*"
        if (!$entries) {throw 'Redis did not cache the verified workspace.'}
        if ($BrowserExecutable) {
            $env:LEXDESK_BROWSER = (Resolve-Path -LiteralPath $BrowserExecutable).Path
            node --test tests/business-browser.test.mjs
            if ($LASTEXITCODE) {throw 'Browser integration test failed.'}
        }
        node --test tests/projects.test.mjs
        if ($LASTEXITCODE) {throw 'Project workflow integration tests failed.'}
        Get-Content tests/verify-projects.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) {throw 'Project persistence verification failed.'}
        node --test tests/application-forms.test.mjs
        if ($LASTEXITCODE) {throw 'Configurable application integration test failed.'}
        Get-Content tests/verify-form-versions.sql -Raw | docker @compose exec -T database psql -Xq -v ON_ERROR_STOP=1 -U lexdesk -d $dbName
        if ($LASTEXITCODE) {throw 'Application version linkage verification failed.'}
        node --test tests/soft-deletion.test.mjs
        if ($LASTEXITCODE) {throw 'Soft deletion integration tests failed.'}
        $oaCount = docker @compose exec -T database psql -XAt -U lexdesk -d $dbName -c 'SELECT count(*) FROM wf_intake_action; SELECT count(*) FROM wf_intake_instance'
        $engineCount = docker @compose exec -T database psql -XAt -U lexdesk -d "${dbName}_workflow" -c 'SELECT count(*) FROM ld_command_result; SELECT count(*) FROM act_hi_procinst'
        if ($LASTEXITCODE -or $oaCount.Count -ne 2 -or ($oaCount -join ',') -ne ($engineCount -join ',')) {throw 'Engine replay duplicated an instance or an action.'}
        $fieldVersions = docker @compose exec -T database psql -XAt -U lexdesk -d "${dbName}_forms" -c "SELECT count(*) FROM wf_form_field f JOIN wf_form_component c ON c.code=f.component_code WHERE form_name='采购单' AND field_key='reason' AND ((version=1 AND field_label='采购事由') OR (version=2 AND field_label='采购说明 V2') OR (version IS NULL AND field_label='采购说明 V2'))"
        if ($LASTEXITCODE -or $fieldVersions -ne '3') {throw 'Missing draft or published field definitions.'}
        $editions = docker @compose exec -T database psql -XAt -U lexdesk -d "${dbName}_forms" -c 'SELECT count(*) FROM wf_form_version'
        if ($LASTEXITCODE -or [int]$editions -lt 2) {throw 'Independent form catalog did not persist both editions.'}
    }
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
