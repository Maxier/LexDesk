param([string]$ServerName = $env:COMPUTERNAME)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
function Run-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker command failed ($LASTEXITCODE)." }
}
function New-Secret {
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 32
        $rng.GetBytes($bytes)
        return [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
    } finally { $rng.Dispose() }
}
$engine = Run-Docker info --format '{{.OSType}}/{{.Architecture}}'
if ($engine -notmatch '^linux/(amd64|x86_64)$') { throw "Expected linux/amd64 Docker engine. Found $engine" }
Run-Docker compose version
foreach ($archive in @('services.tar','application.tar')) {
    $manifest = Get-Content -LiteralPath "$archive.json" -Raw | ConvertFrom-Json
    $needLoad = $false
    foreach ($item in $manifest.images) {
        $actual = docker image ls --no-trunc --quiet $item.tag
        if ($LASTEXITCODE -or $actual -ne $item.id) { $needLoad = $true; break }
    }
    if ($needLoad) {
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne $manifest.sha256) { throw "Checksum mismatch for $archive" }
        Run-Docker load --input $archive
    }
}
if (!(Test-Path -LiteralPath '.env')) {
    $secrets = foreach ($name in @('LEXDESK_DB_PASSWORD','CACHE_PASSWORD','BROKER_PASSWORD','LEXDESK_MINIO_PASSWORD','LEXDESK_FORM_TOKEN','APP_PASSWORD','ADMIN_PASSWORD')) {
        "$name=$(New-Secret)"
    }
    $temp = Join-Path $PSScriptRoot ([guid]::NewGuid().ToString()+'.tmp')
    [IO.File]::WriteAllLines($temp,[string[]]$secrets,[Text.Encoding]::ASCII)
    [IO.File]::Move($temp,(Join-Path $PSScriptRoot '.env'))
}
$tls = (New-Item -ItemType Directory -Path tls -Force).FullName
if (!(Test-Path tls/server.crt) -and !(Test-Path tls/server.key)) {
    if (!$ServerName -or $ServerName -notmatch '^[a-zA-Z0-9][a-zA-Z0-9.-]*$') { throw 'Supply -ServerName with the LAN hostname or IPv4 address.' }
    $sans = @('DNS:localhost','IP:127.0.0.1')
    if ($ServerName -match '^\d+\.\d+\.\d+\.\d+$') { $sans += "IP:$ServerName" } else { $sans += "DNS:$ServerName" }
    $sans += @([Net.Dns]::GetHostAddresses([Net.Dns]::GetHostName()) | Where-Object AddressFamily -eq InterNetwork | ForEach-Object { "IP:$($_.IPAddressToString)" })
    $san = ($sans | Select-Object -Unique) -join ','
    Run-Docker run --rm --network none --user 0 --mount "type=bind,source=$tls,target=/tls" --entrypoint openssl lexdesk/document-converter:20261202 req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 -keyout /tls/server.key -out /tls/server.crt -subj "/CN=$ServerName" -addext "subjectAltName=$san"
}
if (!(Test-Path tls/server.crt) -or !(Test-Path tls/server.key)) { throw 'Restore both tls/server.crt and tls/server.key.' }
Run-Docker compose up -d --pull never
for ($attempt=0; $attempt -lt 60; $attempt++) {
    docker compose exec -T web wget --no-check-certificate -qO /dev/null https://127.0.0.1:8443/api/health/ready 2>$null
    if ($LASTEXITCODE -eq 0) {
        $port = if ($env:LEXDESK_PORT) { $env:LEXDESK_PORT } else { '5178' }
        Write-Host "LexDesk ready: https://$($ServerName):$port/   Login: admin   Initial password: ADMIN_PASSWORD in .env"
        return
    }
    Start-Sleep -Seconds 2
}
throw 'API readiness timed out. Check docker compose ps -a and docker compose logs api web.'
