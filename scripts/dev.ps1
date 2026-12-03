param(
    [ValidateRange(1024,65535)][int]$ApiPort = 5088,
    [ValidateRange(1024,65535)][int]$WebPort = 5178
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Push-Location $root
$api = $null
$originalApiUrl = $env:LEXDESK_API_URL
$originalConnection = $env:ConnectionStrings__LexDesk
$originalRedis = $env:ConnectionStrings__Redis
$originalBroker = $env:ConnectionStrings__RabbitMQ
$originalStorageSecret = $env:Storage__SecretKey
$originalFormToken = $env:Forms__Token
$originalEnv = $env:ASPNETCORE_ENVIRONMENT
$originalDotnetEnv = $env:DOTNET_ENVIRONMENT
try {
    $sdk = if (Test-Path '.dotnet/dotnet.exe') { (Resolve-Path '.dotnet/dotnet.exe').Path } else { 'dotnet' }
    if ($ApiPort -eq $WebPort) { throw "API and web ports must be different." }
    foreach ($port in @($ApiPort, $WebPort)) {
        if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
            throw "Port $port is already in use."
        }
    }

    $local = New-Item -ItemType Directory -Force '.local'
    $envFile = Join-Path $local.FullName 'postgres.env'
    if (!(Test-Path -LiteralPath $envFile)) {
        $password = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
        [IO.File]::WriteAllText($envFile, "LEXDESK_DB_PASSWORD=$password")
    }
    $settings = Get-Content -LiteralPath $envFile -Raw | ConvertFrom-StringData
    if (!$settings.LEXDESK_FORM_TOKEN) {
        $settings.LEXDESK_FORM_TOKEN = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
        [IO.File]::AppendAllText($envFile, [Environment]::NewLine + "LEXDESK_FORM_TOKEN=$($settings.LEXDESK_FORM_TOKEN)" + [Environment]::NewLine)
    }
    if (!$settings.LEXDESK_MINIO_PASSWORD) {
        $settings.LEXDESK_MINIO_PASSWORD = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
        [IO.File]::AppendAllText($envFile, [Environment]::NewLine + "LEXDESK_MINIO_PASSWORD=$($settings.LEXDESK_MINIO_PASSWORD)" + [Environment]::NewLine)
    }
    $env:Storage__SecretKey = $settings.LEXDESK_MINIO_PASSWORD
    $env:Forms__Token = $settings.LEXDESK_FORM_TOKEN
    docker compose --env-file $envFile -f infra/compose.yaml up -d --wait database cache broker minio
    if ($LASTEXITCODE) { throw 'Database startup failed.' }

    $build = ".local/dev-build-$ApiPort"
    & $sdk build server/LexDesk.sln --artifacts-path $build --nologo
    if ($LASTEXITCODE) { throw 'API build failed.' }
    if (!(Test-Path 'apps/web/node_modules/@form-create/antd-designer/package.json')) {
        npm.cmd --prefix apps/web ci --no-fund
        if ($LASTEXITCODE) { throw 'Web dependency installation failed.' }
    }

    $env:ConnectionStrings__LexDesk = "Host=127.0.0.1;Port=15439;Database=lexdesk;Username=lexdesk;Password=$($settings.LEXDESK_DB_PASSWORD);Timeout=3"
    $env:ConnectionStrings__Redis = "127.0.0.1:16389,password=$($settings.LEXDESK_DB_PASSWORD)"
    $env:ConnectionStrings__RabbitMQ = "amqp://lexdesk:$([uri]::EscapeDataString($settings.LEXDESK_DB_PASSWORD))@127.0.0.1:15689/"
    $env:DOTNET_ENVIRONMENT = 'Development'
    $env:ASPNETCORE_ENVIRONMENT = 'Development'
    $dll = "$build/bin/LexDesk.Api/debug/LexDesk.Api.dll"
    $apiUrl = "http://127.0.0.1:$ApiPort"
    docker compose --env-file $envFile -f infra/compose.yaml build intake-flow form-designer document-converter
    if ($LASTEXITCODE) { throw 'Service build failed.' }
    docker compose --env-file $envFile -f infra/compose.yaml stop intake-flow
    if ($LASTEXITCODE) { throw 'Unable to quiesce the approval worker.' }
    & $sdk $dll migrate
    if ($LASTEXITCODE) { throw 'Database migration failed.' }
    & ./scripts/initialize-service-databases.ps1 lexdesk lexdesk_workflow lexdesk_forms
    docker compose --env-file $envFile -f infra/compose.yaml up -d --wait intake-flow form-designer conversion-gateway
    if ($LASTEXITCODE) { throw 'Service startup failed.' }
    try {
        foreach ($suffix in @('a', 'b')) {
            $username = if ($suffix -eq 'a') { 'admin' } else { 'lawyer.b' }
            $credentialFile = Join-Path $local.FullName "$username.xml"
            if (!(Test-Path -LiteralPath $credentialFile)) {
                $value = ConvertTo-SecureString ([Guid]::NewGuid().ToString('N')) -AsPlainText -Force
                [pscredential]::new($username, $value) | Export-Clixml -LiteralPath $credentialFile
            }
            $credential = Import-Clixml -LiteralPath $credentialFile
            [Environment]::SetEnvironmentVariable("LEXDESK_SEED_$($suffix.ToUpperInvariant())", $credential.GetNetworkCredential().Password)
        }
        & $sdk $dll seed-dev
        if ($LASTEXITCODE) { throw 'Development account initialization failed.' }
    } finally {
        Remove-Item Env:LEXDESK_SEED_A,Env:LEXDESK_SEED_B -ErrorAction SilentlyContinue
    }
    $api = Start-Process -FilePath $sdk -ArgumentList $dll,'--urls',$apiUrl -WindowStyle Hidden -PassThru -RedirectStandardOutput ".local/api-$ApiPort.log" -RedirectStandardError ".local/api-$ApiPort-error.log"
    $env:ConnectionStrings__LexDesk = $originalConnection
    $ready = $false
    for ($attempt = 0; $attempt -lt 25; $attempt++) {
        if ($api.HasExited) { throw "API exited. See .local/api-$ApiPort-error.log." }
        try {
            $ready = (Invoke-RestMethod "$apiUrl/api/health/ready" -TimeoutSec 4).database -eq 'connected'
        } catch { $ready = $false }
        if ($ready) { break }
        Start-Sleep -Milliseconds 300
    }
    if (!$ready) { throw "API readiness check failed. See .local/api-$ApiPort.log." }
    & ./scripts/initialize-pilot-workflows.ps1 -ApiUrl $apiUrl
    Push-Location 'apps/web'
    try {
        $env:LEXDESK_API_URL = $apiUrl
        node node_modules/vite/bin/vite.js --port $WebPort
        if ($LASTEXITCODE) { throw 'Web server exited.' }
    } finally { Pop-Location }
} finally {
    $env:ConnectionStrings__LexDesk = $originalConnection
    $env:Storage__SecretKey = $originalStorageSecret
    $env:Forms__Token = $originalFormToken
    $env:LEXDESK_API_URL = $originalApiUrl
    $env:ConnectionStrings__Redis = $originalRedis
    $env:ConnectionStrings__RabbitMQ = $originalBroker
    $env:ASPNETCORE_ENVIRONMENT = $originalEnv
    $env:DOTNET_ENVIRONMENT = $originalDotnetEnv
    if ($api -and !$api.HasExited) { $api.Kill(); $api.WaitForExit() }
    Pop-Location
}
