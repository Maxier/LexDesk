#Requires -Version 5.1
param(
    [Parameter(Mandatory=$true)][string]$DeploymentDir,
    [ValidatePattern('^[a-z0-9][a-z0-9_-]*$')][string]$Project = 'lexdesk'
)
$ErrorActionPreference = 'Stop'
$env:GOMAXPROCS = '2'
$env:GOTRACEBACK = 'single'
$bundle = $PSScriptRoot
$plan = $null # LEXDESK_IMAGE_PLAN
# LEXDESK_API_HELPERS
# LEXDESK_HEALTH_CHECKS

function Test-ServiceFiles($Name, $Tag, $Part, [string]$ContainerId) {
    if ($Name -eq 'api') { return Test-ApiFiles $Tag $Part.application $ContainerId }
    $paths = switch ($Name) {
        'web' { '/usr/share/nginx/html/assets /usr/share/nginx/html/licenses /usr/share/nginx/html/index.html /etc/nginx/conf.d/default.conf' }
        'intake-flow' { '/app/classes /app/lib' }
        default { throw 'Unexpected service.' }
    }
    $cmd = "find $paths -type f -exec sha256sum {} + | LC_ALL=C sort -k2 | sha256sum"
    if ($ContainerId) {
        $result = Run-Docker exec $ContainerId /bin/sh -c $cmd
    } else {
        $result = Run-Docker run --rm --network none --pull never --read-only --cap-drop ALL --security-opt no-new-privileges:true --entrypoint /bin/sh $Tag -c $cmd
    }
    return ($result -split '\s+')[0] -eq $Part.payload.sha256
}

function Test-LoginPage($Web) {
    $port = $Web.Ports | Where-Object { $_.PrivatePort -eq 8443 -and $_.PublicPort -and $_.IP -notmatch ':' } | Select-Object -First 1
    if (!$port) { return $false }
    $ip = if ($port.IP -and $port.IP -ne '0.0.0.0') { $port.IP } else { '127.0.0.1' }
    if ($ip -notmatch '^[0-9.]+$') { return $false }
    $base = "https://${ip}:$([int]$port.PublicPort)"
    $html = (& curl.exe -q -kf --silent --noproxy '*' --max-time 6 "$base/") -join ' '
    if ($LASTEXITCODE -ne 0 -or $html -notmatch 'src="(/assets/index-[A-Za-z0-9_-]+\.js)"') { return $false }
    $bytes = & curl.exe -q -kf --silent --noproxy '*' --max-time 12 -o NUL -w '%{size_download}' "$base$($Matches[1])"
    if ($LASTEXITCODE -ne 0 -or [long]$bytes -le 0) { return $false }
    $csrf = & curl.exe -q -kf --silent --noproxy '*' --max-time 8 "$base/api/auth/csrf"
    return $LASTEXITCODE -eq 0 -and !!$csrf
}

function Show-Services($Status) {
    foreach ($name in $script:all) {
        $c = $Status[$name]
        Write-Host ("{0,-20} {1,-38} {2}" -f $name,$c.Image,$c.Status)
    }
}

if (!$plan) { throw '请使用发布目录中生成的 recover-oa.ps1。' }
$deploy = (Resolve-Path -LiteralPath $DeploymentDir).ProviderPath
Set-Location -LiteralPath $deploy
$compose = Join-Path $deploy 'compose.yaml'
$source = [IO.File]::ReadAllText($compose)
$infra = @('database','cache','broker','minio','document-converter','conversion-gateway','form-designer')
$apps = @('web','api','intake-flow')
$all = $infra + $apps
Write-Host '检查当前实例。不会执行迁移、还原数据库或删除数据卷。'
try {
    $mem = Get-CimInstance Win32_OperatingSystem -Property FreePhysicalMemory,FreeVirtualMemory -OperationTimeoutSec 6
    Write-Host ('可用物理内存 {0:N0} MB，可用虚拟内存 {1:N0} MB。' -f ($mem.FreePhysicalMemory/1024), ($mem.FreeVirtualMemory/1024))
} catch { Write-Warning '无法读取系统内存。' }
$current = Get-ProjectServices
Show-Services $current
$cfg = Run-Docker compose config --format json | Out-String | ConvertFrom-Json
if ($cfg.name -ne $Project -or $cfg.services.api.image -notin @('lexdesk/api:20261216-r3','lexdesk/api:20261216-r3-runtime1','lexdesk/api:20261216-r3-runtime2') -or
    $cfg.services.migrate.image -ne $cfg.services.api.image -or
    (Run-Docker container inspect --format '{{.Id}}' $current.api.Id) -ne $current.api.Id) {
    throw '仅适用已完成对应版本迁移的原部署。请确认 Docker、项目及目录。'
}
foreach ($name in $all) {
    $c = $current[$name]
    if (!$c -or $c.Image -ne $cfg.services.$name.image -or $c.Id -notmatch '^[a-f0-9]{64}$') { throw "容器和部署配置不匹配，请检查 $name 。" }
    if ($name -in $apps -and ($c.Image -notin @("lexdesk/${name}:20261216-r3","lexdesk/${name}:20261216-r3-runtime1","lexdesk/${name}:20261216-r3-runtime2") -or
        $cfg.services.$name.working_dir -or $cfg.services.$name.entrypoint)) { throw "$name 版本或启动配置不匹配。" }
}
# Only start existing stopped containers. Do not recreate infrastructure or start one-off jobs.
$stopped = @($all | Where-Object { $current[$_].State -in @('exited','created') })
if ($stopped.Count) {
    Write-Host "启动已停止的服务 $($stopped -join ', ')"
    $ids = @($stopped | ForEach-Object { $current[$_].Id })
    Run-Docker start @ids | Out-Null
    Start-Sleep -Seconds 4
    $current = Get-ProjectServices
}
$needs = @()
foreach ($name in $apps) {
    $c = $current[$name]
    $part = $plan.parts.("lexdesk/${name}:20261216-r3")
    $valid = $false
    if ($c.State -eq 'running') {
        try { $valid = Test-ServiceFiles $name $c.Image $part $c.Id }
        catch {
            $c = (Get-ProjectServices)[$name]
            if ($c.State -eq 'running') { throw }
        }
    }
    if (!$valid) {
        $needs += $name
        Write-Warning "$name 文件未通过校验或容器未正常运行。"
    } else { Write-Host "[OK] $name 程序文件校验通过。" }
}
$updated = $source
$targets = @{}
if ($needs.Count) {
    $stream = [IO.File]::OpenRead((Join-Path $bundle 'images.tar'))
    try {
        if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $plan.sha256) { throw '原包校验失败，未切换服务。' }
        foreach ($name in $needs) {
            $base = "lexdesk/${name}:20261216-r3"
            $part = $plan.parts.$base
            $new = "$base-runtime2"
            $old = $current[$name].Image
            $targets[$name] = $new
            $pattern = '(?m)^([ \t]*image:[ \t]*["'']?)' + [regex]::Escape($old) + '(?=["'']?[ \t]*(?:#.*)?\r?$)'
            $count = if ($name -eq 'api') { 2 } else { 1 }
            if ([regex]::Matches($updated,$pattern).Count -ne $count) { throw "无法确认 $name 镜像配置。" }
            $updated = [regex]::Replace($updated,$pattern,('${1}' + $new))
            Write-Host "从已校验的原包中恢复 $name 。"
            Import-LexDeskLayout $stream $part $new
            if (!(Test-ServiceFiles $name $new $part)) { throw "$name 恢复镜像校验失败，未切换服务。" }
            if ($name -eq 'api') { Assert-ApiStartup $new }
        }
    } finally { $stream.Dispose() }
    $snapshot = Get-ProjectServices
    if ([IO.File]::ReadAllText($compose) -cne $source) { throw '部署配置已变化，取消切换。' }
    foreach ($name in $needs) {
        if ($snapshot[$name].Id -ne $current[$name].Id) { throw '容器已发生变化，取消切换。' }
    }
    $id = [guid]::NewGuid().ToString('N')
    $saved = Join-Path $deploy "backups/recover-$id.yaml"
    $null = New-Item -ItemType Directory -Force -Path (Join-Path $deploy 'backups')
    $temp = Join-Path $deploy "$id.tmp"
    [IO.File]::WriteAllText($temp,$updated,(New-Object Text.UTF8Encoding($false)))
    [IO.File]::Replace($temp,$compose,$saved)
    Write-Host "原配置已保存到 $saved"
    try {
        $effective = Run-Docker compose config --format json | Out-String | ConvertFrom-Json
        foreach ($name in $needs) {
            if ($effective.services.$name.image -ne $targets[$name]) { throw "$name 镜像配置校验失败。" }
        }
    } catch {
        Copy-Item -LiteralPath $saved -Destination $compose -Force
        throw
    }
    Run-Docker compose up -d --no-deps --pull never --force-recreate @needs
} elseif (!(Test-WebReady $current.web) -or !(Test-LoginPage $current.web)) {
    # Allow normal startup, including nginx's short DNS cache, before restarting.
    Start-Sleep -Seconds 10
    $current = Get-ProjectServices
    if (!(Test-WebReady $current.web) -or !(Test-LoginPage $current.web)) {
        Write-Host '网页就绪检查未通过，重新启动现有接口和网页。'
        Run-Docker restart $current.api.Id $current.web.Id | Out-Null
    }
}
for ($n = 0; $n -lt 35; $n++) {
    $status = Get-ProjectServices
    if ($n -lt 6 -and $status.web.Status -match 'health: starting') {
        Start-Sleep -Seconds 2
        continue
    }
    if ((Test-WebReady $status.web) -and (Test-LoginPage $status.web)) {
        Show-Services $status
        Write-Host '[OK] 服务器本机已能打开登录页，入口脚本、登录接口和数据库连通。请用原网址登录。' -ForegroundColor Green
        $verifyServices = $false # LEXDESK_SERVICE_CHECK
        if ($verifyServices -and !(Test-WebReady $status.web -Services)) {
            Write-Warning '登录已恢复，审批心跳、挂起指令或附件存储仍需检查。'
            exit 2
        }
        $bad = @($all | Where-Object { $status[$_].State -ne 'running' -or $status[$_].Status -match 'unhealthy|health: starting' })
        if ($bad.Count) { Write-Warning "仍需检查 $($bad -join ', ')" }
        return
    }
    Start-Sleep -Seconds 2
}
Show-Services $status
throw '登录页或数据库尚未就绪，请提供以上服务状态。不要运行旧升级命令或还原数据库。'
