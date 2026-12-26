#Requires -Version 5.1
# Restore into a disposable container only. No published ports or live volumes.
param(
    [Parameter(Mandatory=$true)][string]$BackupDir,
    [string]$PostgresImage = 'postgres:15-alpine'
)
$ErrorActionPreference = 'Stop'
function Invoke-BackupDocker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Backup check failed running docker $($args[0]) (exit $LASTEXITCODE)." }
}
$dir = (Resolve-Path -LiteralPath $BackupDir).ProviderPath
$manifest = Get-Content -Raw -LiteralPath (Join-Path $dir 'checksums.json') | ConvertFrom-Json
foreach ($file in @('compose.yaml','.env','tls/server.key','tls/server.crt','volumes.json','images.txt','keys.tar','files.tar','broker.tar','lexdesk.dump','lexdesk_workflow.dump','lexdesk_forms.dump')) {
    if (($manifest.file -replace '\\','/') -notcontains $file) { throw "Missing backup entry: $file" }
}
foreach ($item in $manifest) {
    $path = [IO.Path]::GetFullPath((Join-Path $dir $item.file))
    if (!$path.StartsWith($dir + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid manifest path.' }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash -ne $item.sha256) { throw "Backup digest mismatch: $($item.file)" }
}
$probe = 'lexdesk-restore-' + [guid]::NewGuid().ToString('N')
$cid = Invoke-BackupDocker run -d --network none --pull never --name $probe --mount "type=bind,source=$dir,target=/backup,readonly" -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=lexdesk $PostgresImage
if ($cid -notmatch '^[0-9a-f]{64}$') { throw 'Invalid isolated database ID.' }
try {
    $online=$false
    for ($i=0;$i -lt 60;$i++) {
        & docker exec $cid pg_isready -q -h 127.0.0.1 -U lexdesk
        if (!$LASTEXITCODE) { $online=$true; break }
        Start-Sleep -Seconds 1
    }
    if (!$online) { throw 'Isolated database startup timed out.' }
    foreach ($database in @('lexdesk','lexdesk_workflow','lexdesk_forms')) {
        if ($database -ne 'lexdesk') { Invoke-BackupDocker exec $cid createdb -U lexdesk $database }
        Invoke-BackupDocker exec $cid pg_restore --exit-on-error --no-owner --no-privileges -U lexdesk -d $database "/backup/$database.dump"
        $tables = Invoke-BackupDocker exec $cid psql -XAt -U lexdesk -d $database -c "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')"
        Write-Host "Restored $database ($tables tables)."
    }
    foreach ($archive in @('keys','broker','files')) {
        Invoke-BackupDocker exec $cid tar -tf "/backup/$archive.tar" | Out-Null
    }
    Write-Host 'All hashes, three database restores and volume archive indexes verified.'
} finally {
    Invoke-BackupDocker rm -f -v $cid | Out-Null
}
