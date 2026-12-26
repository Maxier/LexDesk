#Requires -Version 5.1
param(
    [ValidatePattern('^[a-z0-9][a-z0-9_-]*$')][string]$Project = 'lexdesk',
    [string]$DeploymentDir,
    [switch]$RepairApi
)
$ErrorActionPreference = 'Stop'
$bundle = $PSScriptRoot
$plan = $null # LEXDESK_IMAGE_PLAN
# LEXDESK_API_HELPERS

# Use Docker Desktop's local engine directly. Do not start the Docker CLI or
# Compose for read-only checks, even if Windows is low on commit space.
function Read-DesktopStatus([string]$Request) {
    $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', 'dockerDesktopLinuxEngine',
        [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::Asynchronous)
    try {
        $pipe.Connect(4000)
        $bytes = [Text.Encoding]::ASCII.GetBytes("$Request HTTP/1.0`r`nHost: localhost`r`nConnection: close`r`n`r`n")
        if (!$pipe.WriteAsync($bytes, 0, $bytes.Length).Wait(4000)) { throw 'Docker 写入超时。' }
        $reader = [IO.StreamReader]::new($pipe)
        $task = $reader.ReadToEndAsync()
        if (!$task.Wait(10000)) { throw 'Docker 读取超时。' }
        $response = $task.Result -split "`r`n`r`n", 2
        if ($response[0] -notmatch '^HTTP/1\.[01] 200 ') {
            throw "Docker 未返回有效结果。$(($response[0] -split '\r\n')[0])"
        }
        return $response
    } finally { $pipe.Dispose() }
}

function Get-ProjectServices {
    $filter = [Uri]::EscapeDataString('{"label":["com.docker.compose.project=' + $Project + '"]}')
    $response = Read-DesktopStatus "GET /containers/json?all=true&filters=$filter"
    $services = @{}
    foreach ($c in (ConvertFrom-Json -InputObject $response[1])) {
        $name = $c.Labels.'com.docker.compose.service'
        if ($c.Labels.'com.docker.compose.project' -ne $Project -or $c.Labels.'com.docker.compose.oneoff' -eq 'True') { continue }
        if ($services.ContainsKey($name)) { throw "检测到多个 $name 容器，无法确认运行版本。" }
        $services[$name] = $c
    }
    if (!$services.web -or !$services.api) { throw "没有找到 $Project 的 Web 和 API 容器。请核对 Docker Desktop 和项目名称。" }
    return $services
}

function Get-GssSize($Api) {
    if ($Api.Id -notmatch '^[0-9a-f]{64}$') { throw 'API 容器编号无效。' }
    $r = Read-DesktopStatus "HEAD /containers/$($Api.Id)/archive?path=/usr/lib/x86_64-linux-gnu/libgssapi_krb5.so.2.2"
    if ($r[0] -notmatch '(?im)^X-Docker-Container-Path-Stat:\s*([A-Za-z0-9+/=]+)') { throw '无法获取系统库大小。' }
    return (ConvertFrom-Json -InputObject ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1])))).size
}

function Test-WebReady($Web, [switch]$Services) {
    $port = $Web.Ports | Where-Object { $_.PrivatePort -eq 8443 -and $_.PublicPort -and $_.IP -notmatch ':' } | Select-Object -First 1
    if (!$port) { return $false }
    $ip = if ($port.IP -and $port.IP -ne '0.0.0.0') { $port.IP } else { '127.0.0.1' }
    if ($ip -notmatch '^[0-9.]+$') { return $false }
    try {
        if ($Services) {
            $result = & curl.exe -q -kfsS --noproxy '*' --max-time 8 "https://${ip}:$([int]$port.PublicPort)/api/health/services"
            return $LASTEXITCODE -eq 0 -and (ConvertFrom-Json -InputObject $result).status -eq 'ready'
        }
        $body = & curl.exe -q -kfsS --noproxy '*' --max-time 8 "https://${ip}:$([int]$port.PublicPort)/api/health/ready"
        return $LASTEXITCODE -eq 0 -and (ConvertFrom-Json -InputObject $body).database -eq 'connected'
    } catch { return $false }
}

function Show-Status($Services) {
    $ok = $true
    foreach ($key in 'web','api','database','form-designer','intake-flow','document-converter','conversion-gateway','broker','cache','minio') {
        $item = $Services[$key]
        Write-Host ("{0,-20} {1,-36} {2}" -f $key, $item.Image, $item.Status)
        if ($item.State -ne 'running' -or $item.Status -match '\(unhealthy\)|health: starting') { $ok = $false }
    }
    if ($Services.web.Status -notmatch '\(healthy\)' -or $Services.'document-converter'.Status -notmatch '\(healthy\)') { $ok = $false }
    if (Test-WebReady $Services.web) { Write-Host '[OK] 网页、接口、数据库连接正常。' -ForegroundColor Green }
    else { Write-Warning '无法从本机确认网页、接口和数据库连通。'; $ok = $false }
    $verifyServices = $false # LEXDESK_SERVICE_CHECK
    if ($verifyServices) {
        if (Test-WebReady $Services.web -Services) { Write-Host '[OK] 审批心跳与附件存储正常，当前无挂起指令。' -ForegroundColor Green }
        else { Write-Warning '请检查审批服务心跳、挂起指令和附件存储。登录成功不代表业务可办。'; $ok = $false }
    }
    if ($Services.web.Image -notin @('lexdesk/web:20261216-r3','lexdesk/web:20261216-r3-runtime2') -or $Services.api.Image -notin @($oldTag,$newTag) -or
        $Services.'intake-flow'.Image -notin @('lexdesk/intake-flow:20261216-r3','lexdesk/intake-flow:20261216-r3-runtime2') -or
        $Services.'document-converter'.Image -ne 'lexdesk/document-converter:20261216-r3') {
        Write-Warning '当前运行版本与 20261216 R3 修复版不一致。'
        $ok = $false
    }
    return $ok
}

if (!$plan) { throw '请使用发布目录中已生成的 check-oa.ps1。' }
$part = $plan.parts.'lexdesk/api:20261216-r3'
$oldTag = 'lexdesk/api:20261216-r3-runtime1'
$newTag = 'lexdesk/api:20261216-r3-runtime2'
try {
    $mem = Get-CimInstance Win32_OperatingSystem -Property FreePhysicalMemory,FreeVirtualMemory -OperationTimeoutSec 8
    Write-Host ('Windows 当前可用物理内存 {0:N0} MB，可用虚拟内存 {1:N0} MB。' -f ($mem.FreePhysicalMemory / 1024), ($mem.FreeVirtualMemory / 1024))
} catch { Write-Warning '无法读取 Windows 内存计数器。' }
$current = Get-ProjectServices
$ready = Show-Status $current
$size = Get-GssSize $current.api
$expected = $part.application.gssSize
Write-Host "libgssapi_krb5.so.2.2 实际大小 $size 字节，预期 $expected 字节。"
if ($size -eq $expected) {
    if (!$ready) { Write-Warning '服务尚未全部就绪，请保留上述结果，不要重复升级。'; exit 2 }
    Write-Host '[OK] 当前版本和服务检查通过。无需重复升级。' -ForegroundColor Green
    return
}
if (!$RepairApi) {
    Write-Warning '接口系统库大小异常。本次仅检查，未修改服务。请在内存充足时使用 -RepairApi 单独修复。'
    exit 3
}

if (!$DeploymentDir -or $current.api.Image -ne $oldTag -or $current.web.Image -notin @('lexdesk/web:20261216-r3','lexdesk/web:20261216-r3-runtime2')) {
    throw '只支持已完成 update-147 迁移并指定 -DeploymentDir 的部署。未修改服务。'
}
$deploy = (Resolve-Path -LiteralPath $DeploymentDir).ProviderPath
Set-Location -LiteralPath $deploy
$compose = Join-Path $deploy 'compose.yaml'
$cfg = Run-Docker compose config --format json | Out-String | ConvertFrom-Json
if ($cfg.name -ne $Project -or $cfg.services.api.image -ne $oldTag -or $cfg.services.migrate.image -ne $oldTag -or
    (Run-Docker container inspect --format '{{.Id}}' $current.api.Id) -ne $current.api.Id -or
    $cfg.services.api.working_dir -or $cfg.services.api.entrypoint) {
    throw '当前部署目录、服务或镜像配置与运行实例不一致。未修改服务。'
}
$sourceText = [IO.File]::ReadAllText($compose)
$pattern = '(?m)^([ \t]*image:[ \t]*["'']?)' + [regex]::Escape($oldTag) + '(?=["'']?[ \t]*(?:#.*)?\r?$)'
if ([regex]::Matches($sourceText,$pattern).Count -ne 2) { throw '无法确认接口和迁移镜像配置。未修改服务。' }
$newText = [regex]::Replace($sourceText,$pattern,('${1}' + $newTag))
Write-Host '从原包校验恢复系统库及接口文件，当前服务继续运行。'
$stream = [IO.File]::OpenRead((Join-Path $bundle 'images.tar'))
try {
    if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $plan.sha256) { throw '原更新包校验失败。' }
    Import-LexDeskLayout $stream $part $newTag
} finally { $stream.Dispose() }
if (!(Test-ApiFiles $newTag $part.application)) { throw '接口或系统库文件校验失败。未切换服务。' }
Assert-ApiStartup $newTag
if ([IO.File]::ReadAllText($compose) -cne $sourceText -or (Get-ProjectServices).api.Id -ne $current.api.Id) {
    throw '部署已发生变化，已取消切换。'
}
$id = [guid]::NewGuid().ToString('N')
$saved = Join-Path $deploy "backups/api-$id.yaml"
$null = New-Item -ItemType Directory -Force -Path (Join-Path $deploy 'backups')
$temp = Join-Path $deploy "$id.tmp"
[IO.File]::WriteAllText($temp,$newText,(New-Object Text.UTF8Encoding($false)))
[IO.File]::Replace($temp,$compose,$saved)
Write-Host "只切换 API，配置已备份至 $saved"
try {
    $effective = Run-Docker compose config --format json | Out-String | ConvertFrom-Json
    if ($effective.services.api.image -ne $newTag -or $effective.services.migrate.image -ne $newTag) { throw '镜像配置校验失败。' }
    Run-Docker compose up -d --pull never --no-deps api
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        $after = Get-ProjectServices
        if ($after.api.Image -eq $newTag -and $after.api.State -eq 'running' -and
            $after.web.Status -match '\(healthy\)' -and (Test-WebReady $after.web) -and (Get-GssSize $after.api) -eq $expected) {
            Write-Host '[OK] 接口系统库已修复，数据库连接正常。未执行数据库迁移。' -ForegroundColor Green
            if (!(Show-Status $after)) { Write-Warning '其余服务尚未全部就绪，请检查上方状态。'; exit 2 }
            return
        }
    }
    throw '接口就绪检查超时。'
} catch {
    $reason = $_.Exception.Message
    if ([IO.File]::ReadAllText($compose) -ceq $newText) {
        Copy-Item -LiteralPath $saved -Destination $compose -Force
        Write-Warning "切换未通过检查，正在重新启动之前的 API。$reason"
        Run-Docker compose up -d --pull never --no-deps api
    }
    throw "接口修复未完成。$reason 原配置位于 $saved"
}
