#Requires -Version 5.1
param(
    [Parameter(Mandatory = $true)][string]$DeploymentDir,
    [string]$BundleDir,
    [switch]$ImagesOnly,
    [switch]$ReloadImages
)
$ErrorActionPreference = 'Stop'
$bundle = $PSScriptRoot
if ($BundleDir) { $bundle = (Resolve-Path -LiteralPath $BundleDir).ProviderPath }
$deploy = (Resolve-Path -LiteralPath $DeploymentDir).ProviderPath
Set-Location -LiteralPath $deploy

function Run-Docker {
    $operation = $args[0]
    if ($operation -in @('compose','image')) { $operation += " " + $args[1] }
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "docker $operation failed (exit $LASTEXITCODE)." }
}

function Test-LexDeskImage($Image, $Part) {
    $id = Run-Docker image ls --no-trunc --quiet $Image.tag
    if (!$id) { return $false }
    $installed = (Run-Docker image inspect $Image.tag | Out-String | ConvertFrom-Json)[0]
    if ($Part -and $installed.Id -notin @($Part.index, $Part.config, $Part.platform)) { return $false }
    return $installed.Os -eq 'linux' -and $installed.Architecture -eq 'amd64' -and
        ($installed.RootFS.Layers -join ',') -eq ($Image.layers -join ',')
}

function Import-LexDeskLayout([IO.FileStream]$Stream, $Part, [string]$Tag) {
    # Transfer blobs over the local BuildKit session. The Docker driver publishes
    # directly to this engine's store, without an export back through /images/load.
    $context = Run-Docker context show
    $builder = Run-Docker buildx inspect $context
    if (!($builder -match '^Driver:\s+docker\s*$')) {
        throw 'Use the built-in Docker Desktop builder for the current Docker context.'
    }
    if ($Part.platform -notmatch '^sha256:[0-9a-f]{64}$') { throw 'Invalid OCI manifest digest.' }
    $folder = Join-Path $bundle ('lexdesk-oci-' + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $folder
    try {
        $layout = Join-Path $folder 'layout'
        $null = New-Item -ItemType Directory -Path (Join-Path $layout 'blobs/sha256')
        $null = New-Item -ItemType Directory -Path (Join-Path $folder 'definition')
        $buffer = New-Object byte[] 65536
        foreach ($entry in $Part.files) {
            if ($entry.name -notmatch '^(oci-layout|index\.json|blobs/sha256/[a-f0-9]{64})$') {
                throw 'Invalid layout entry in this release.'
            }
            $Stream.Position = [long]$entry.offset
            $remaining = [long]$entry.length
            $dest = [IO.File]::Create((Join-Path $layout $entry.name))
            try {
                while ($remaining -gt 0) {
                    $read = $Stream.Read($buffer, 0, [Math]::Min([long]$buffer.Length,$remaining))
                    if (!$read) { throw 'Truncated image archive.' }
                    $dest.Write($buffer, 0, $read)
                    $remaining -= $read
                }
            } finally { $dest.Dispose() }
        }
        # Use the archive's own Linux/amd64 manifest. No RUN steps or network pulls.
        $definition = "FROM lexbase`n"
        $layerIndex = 0
        foreach ($blob in $Part.payload.layers) {
            if ($blob -notmatch '^blobs/sha256/[a-f0-9]{64}$') { throw 'Invalid service layer.' }
            $name = "payload-$layerIndex.tar.gz"
            Copy-Item -LiteralPath (Join-Path $layout $blob) -Destination (Join-Path $folder "definition/$name")
            $definition += "ADD $name /`n"
            $layerIndex++
        }
        if ($Part.application) {
            # Copy the verified compressed publish layer, not files from the failing container.
            $blob = $Part.application.blob
            if ($blob -notmatch '^blobs/sha256/[a-f0-9]{64}$') { throw 'Invalid API publish layer.' }
            Copy-Item -LiteralPath (Join-Path $layout $blob) -Destination (Join-Path $folder 'definition/payload.tar.gz')
            $native = $Part.application.native
            if ($native -notmatch '^blobs/sha256/[a-f0-9]{64}$') { throw 'Invalid native library layer.' }
            Copy-Item -LiteralPath (Join-Path $layout $native) -Destination (Join-Path $folder 'definition/native.tar.gz')
            $definition += "ADD native.tar.gz /`nADD payload.tar.gz /opt/lexdesk-fresh/`nWORKDIR /opt/lexdesk-fresh/app`n"
        }
        [IO.File]::WriteAllText((Join-Path $folder 'definition/Dockerfile'), $definition)
        Push-Location -LiteralPath $folder
        try {
            $source = 'lexbase=oci-layout://./layout@' + $Part.platform
            Run-Docker buildx build --builder $context --platform linux/amd64 --no-cache --pull=false --network=none --provenance=false --progress=plain --build-context $source --tag $Tag ./definition
        } finally { Pop-Location }
    } finally {
        $resolved = (Resolve-Path -LiteralPath $folder).ProviderPath
        if ((Split-Path $resolved -Parent) -eq $bundle.TrimEnd('\') -and
            (Split-Path $resolved -Leaf) -match '^lexdesk-oci-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Continue
        }
    }
}

function Test-ApiFiles([string]$Tag, $Application, [string]$ContainerId) {
    $check = 'set -e; wc -c < LexDesk.Api.runtimeconfig.json; find . -type f -exec sha256sum {} + | LC_ALL=C sort -k2 | sha256sum'
    foreach ($path in $Application.libraries) {
        if ($path -notmatch '^/usr/lib/[A-Za-z0-9_./-]+$') { throw 'Invalid native library path.' }
    }
    $check += '; sha256sum ' + ($Application.libraries -join ' ') + ' | sha256sum'
    if ($ContainerId) {
        $result = @(Run-Docker exec $ContainerId /bin/sh -c $check)
    } else {
        $result = @(Run-Docker run --rm --pull never --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true --entrypoint /bin/sh $Tag -c $check)
    }
    Write-Host "${Tag} runtimeconfig size: $($result[0]) bytes (expected $($Application.runtimeSize))."
    return $result.Count -eq 3 -and $result[0].Trim() -eq [string]$Application.runtimeSize -and
        ($result[1] -split '\s+')[0] -eq $Application.sha256 -and
        ($result[2] -split '\s+')[0] -eq $Application.nativeHash
}

function Assert-ApiStartup([string]$Tag) {
    # No Compose network, deployment secrets, volumes or published ports. Never run a migration here.
    Write-Host 'Checking .NET startup without access to the deployment database.'
    $probe = Run-Docker run -d --pull never --network none --cap-drop ALL --security-opt no-new-privileges:true `
        --env 'ConnectionStrings__LexDesk=Host=127.0.0.1;Database=offline_startup_probe;Timeout=1' `
        --env 'ASPNETCORE_URLS=http://127.0.0.1:18080' $Tag
    if ($probe -notmatch '^[a-f0-9]{64}$') { throw 'Unexpected startup probe container ID.' }
    try {
        for ($attempt = 0; $attempt -lt 45; $attempt++) {
            if ((Run-Docker inspect --format '{{.State.Running}}' $probe) -ne 'true') { break }
            if ((Run-Docker logs --tail 50 $probe) -match 'Now listening on: http://127\.0\.0\.1:18080') {
                Write-Host 'API startup verified.'
                return
            }
            Start-Sleep -Seconds 1
        }
        Run-Docker logs --tail 25 $probe
        throw "API failed to start (exit $(Run-Docker inspect --format '{{.State.ExitCode}}' $probe)). No services stopped."
    } finally {
        Run-Docker rm -f $probe | Out-Null
    }
}

function Import-LexDeskImage([IO.FileStream]$Stream, $Part) {
    # Keep all bytes out of PowerShell's text pipeline, including on Windows PowerShell 5.1.
    # A generated per-image plan reuses whole tar records, including shared layers.
    $ranges = @(@{offset=0; length=$Stream.Length})
    if ($Part) { $ranges = $Part.ranges }
    $buffer = New-Object byte[] 65536
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo.FileName = (Get-Command docker.exe -CommandType Application | Select-Object -First 1).Source
    $process.StartInfo.Arguments = 'image load --quiet'
    $process.StartInfo.UseShellExecute = $false
    $process.StartInfo.RedirectStandardInput = $true
    $process.StartInfo.EnvironmentVariables['GOMAXPROCS'] = '2'
    $process.StartInfo.EnvironmentVariables['GOTRACEBACK'] = 'single'
    try {
        if (!$process.Start()) { throw 'Could not start docker image load.' }
        $pipe = $process.StandardInput.BaseStream
        try {
            foreach ($range in $ranges) {
                $Stream.Position = [long]$range.offset
                $remaining = [long]$range.length
                while ($remaining -gt 0) {
                    $read = $Stream.Read($buffer, 0, [Math]::Min([long]$buffer.Length,$remaining))
                    if (!$read) { throw 'Incomplete image archive.' }
                    $pipe.Write($buffer, 0, $read)
                    $remaining -= $read
                }
            }
            if ($Part) {
                $tail = [Convert]::FromBase64String($Part.tail)
                $pipe.Write($tail, 0, $tail.Length)
            }
        } finally {
            $pipe.Close()
            $process.WaitForExit()
        }
        if ($process.ExitCode -ne 0) { throw "docker image load failed (exit $($process.ExitCode))." }
    } finally {
        $process.Dispose()
    }
}

$compose = Join-Path $deploy 'compose.yaml'
foreach ($file in @('compose.yaml', '.env', 'tls/server.crt', 'tls/server.key')) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing $file in the existing deployment directory." }
}
$db = Run-Docker compose ps -q database
if (!$db) { throw 'The existing LexDesk database must be running. Check the deployment directory and Compose project name.' }
$engine = Run-Docker info --format '{{.OSType}}/{{.Architecture}}'
if ($engine -notmatch '^linux/(amd64|x86_64)$') { throw "Expected linux/amd64 Docker engine, found $engine." }

$archive = Join-Path $bundle 'images.tar'
$manifest = Get-Content -Raw -LiteralPath (Join-Path $bundle 'images.json') | ConvertFrom-Json
$version = '20261216-r3'
$supportedVersions = @('20261202', '20261211', '20261216', '20261216-r2', '20261216-r3', '20261216-r3-runtime1', '20261216-r3-runtime2', $version) | Select-Object -Unique
$updatedServices = @('web', 'api', 'intake-flow', 'document-converter')
$expectedTags = @($updatedServices | ForEach-Object { "lexdesk/${_}:$version" })
if ($manifest.images.Count -ne $expectedTags.Count -or (Compare-Object $expectedTags $manifest.images.tag)) {
    throw 'Unexpected release image list. Check that all files belong to the same upgrade package.'
}
# Offline packaging can embed the exact tar offsets without changing the original images.tar.
$plan = $null # LEXDESK_IMAGE_PLAN
if ($plan -and $manifest.sha256 -ne $plan.sha256) { throw 'The image plan and images.json belong to different releases.' }
$config = (Run-Docker compose config --format json | Out-String | ConvertFrom-Json)
$inputText = [IO.File]::ReadAllText($compose)
$updated = $inputText
$targets = @{}
foreach ($image in $manifest.images) {
    $repo = $image.tag.Split(':')[0]
    $services = @($repo.Split('/')[1])
    $versions = $supportedVersions
    if ($repo -in @('lexdesk/web','lexdesk/intake-flow')) { $versions += "$version-runtime2" }
    $target = $image.tag
    if ($repo -eq 'lexdesk/api') {
        $services += 'migrate'
        if ($plan.parts.($image.tag).application) {
            $versions += @("$version-runtime1", "$version-runtime2")
            $target = "$($image.tag)-runtime2"
            foreach ($service in $services) {
                if ($config.services.$service.working_dir -or $config.services.$service.entrypoint) {
                    throw "Remove the custom working directory or entrypoint override for $service before using API repair."
                }
            }
        }
    }
    $versionPattern = ($versions | ForEach-Object { [regex]::Escape($_) }) -join '|'
    foreach ($service in $services) {
        $oldImage = $config.services.$service.image
        if ($oldImage -notin @($versions | ForEach-Object { "${repo}:$_" })) { throw "Unsupported source image for ${service}: $oldImage" }
        $targets[$service] = $target
    }
    $pattern = '(?m)^(\s*image:\s*["'']?)' + [regex]::Escape($repo) + ':(?:' + $versionPattern + ')(?=["'']?(?:[ \t]*(?:#.*)?)?\r?$)'
    if ([regex]::Matches($updated,$pattern).Count -ne $services.Count) { throw "Cannot safely update image references for $repo in compose.yaml." }
    $updated = [regex]::Replace($updated,$pattern,('${1}' + $target))
}
$existingFirm = Run-Docker compose exec -T database psql -XAt -v ON_ERROR_STOP=1 -U lexdesk -d lexdesk -c 'SELECT EXISTS (SELECT 1 FROM law_firm)'
if ($existingFirm -ne 't') { throw 'No existing firm found in this database. Check the deployment directory.' }

Write-Host 'Verifying images.tar before stopping any services.'
$stream = [IO.File]::OpenRead($archive)
try {
    if ((Get-FileHash -Algorithm SHA256 -InputStream $stream).Hash -ne $manifest.sha256) { throw 'Image archive checksum mismatch.' }
    $loaded = $false
    foreach ($image in $manifest.images) {
        $tag = $image.tag
        $part = $null
        if ($plan) {
            $part = $plan.parts.$tag
            if (!$part) { throw "Missing import plan for $tag." }
        }
        if ($part.application) {
            if (Test-LexDeskImage $image $part) {
                try {
                    if (Test-ApiFiles $tag $part.application) {
                        Write-Host 'The original API files currently match the release.'
                    } else { Write-Warning 'The original API files differ from the release.' }
                } catch { Write-Warning "Could not read the original API files. $($_.Exception.Message)" }
            }
            $repaired = $targets.api
            Write-Host "Reinstalling the API from the offline archive into a separate image: $repaired"
            Import-LexDeskLayout $stream $part $repaired
            if (!(Test-ApiFiles $repaired $part.application)) { throw 'API file verification failed before service shutdown.' }
            Write-Host "Verified all $($part.application.count) API files."
            Assert-ApiStartup $repaired
            continue
        }
        if (!$ReloadImages -and (Test-LexDeskImage $image $part)) {
            Write-Host "Already verified: $tag"
            continue
        }
        if ($part -or !$loaded) {
            $label = if ($part) { $tag } else { 'images.tar' }
            try {
                if ($part.files) {
                    Write-Host "Offline BuildKit import: $label (local OCI layers)"
                    Import-LexDeskLayout $stream $part $tag
                } else {
                    Write-Host "Streaming $label (64 KiB blocks)"
                    Import-LexDeskImage $stream $part
                }
            } catch { throw "Import failed for $label before service shutdown. $($_.Exception.Message)" }
            $loaded = $true
        }
        if (!(Test-LexDeskImage $image $part)) { throw "Unexpected image contents for $tag." }
        Write-Host "Verified: $tag"
    }
} finally {
    $stream.Dispose()
}
if ($plan) {
    Write-Host 'Checking the converter in a temporary offline container.'
    Run-Docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true --entrypoint /usr/bin/python3 "lexdesk/document-converter:$version" -B -c 'import converter'
}
if ($ImagesOnly) { Write-Host 'All images verified. No services stopped.'; return }

# Resolve the actual mounts before stopping the applications. Never create
# a similarly named empty volume when a deployment uses a project override.
$volumeSources = @{}
foreach ($item in @(@('minio','/data','files'),@('broker','/var/lib/rabbitmq','broker'),@('api','/home/app/.aspnet/DataProtection-Keys','keys'))) {
    $cid = Run-Docker compose ps -a -q $item[0]
    if (!$cid) { throw "Cannot verify the existing $($item[0]) volume." }
    $mounts = Run-Docker inspect --format '{{json .Mounts}}' $cid | Out-String | ConvertFrom-Json
    $volume = @($mounts | Where-Object { $_.Destination -eq $item[1] -and $_.Type -eq 'volume' })
    if ($volume.Count -ne 1 -or !$volume[0].Name) { throw "Expected one named volume at $($item[1])." }
    $volumeSources[$item[2]] = $volume[0].Name
}
$backupImage = Run-Docker inspect --format '{{.Image}}' $db
$originalContainers = @(Run-Docker compose ps -q form-designer intake-flow api web)
$storageContainers = @(Run-Docker compose ps -q broker minio)
if ($storageContainers.Count -ne 2) { throw 'Start MinIO and the broker before taking a consistent backup.' }
$backup = (New-Item -ItemType Directory -Path (Join-Path $deploy ('backups/upgrade-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))) -Force).FullName
# Private settings and TLS keys must not inherit a shared folder's broad ACL.
if ($env:OS -eq 'Windows_NT') {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls.exe $backup /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot protect the backup directory.' }
}
foreach ($file in @('compose.yaml','.env','tls','bootstrap.cjs','conversion-gateway.conf','schema.sql','split-databases.sh','compose.override.yaml','compose.override.yml')) {
    $src = Join-Path $deploy $file
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $backup -Recurse -Force }
}
foreach ($file in @('.env','compose.yaml','tls/server.crt','tls/server.key')) {
    if (!(Test-Path -LiteralPath (Join-Path $backup $file) -PathType Leaf)) { throw "Missing deployment file: $file. No services stopped." }
}
$volumeSources | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $backup 'volumes.json') -Encoding UTF8
Run-Docker compose config --images | Set-Content -LiteralPath (Join-Path $backup 'images.txt') -Encoding UTF8
Run-Docker run --rm --network none --pull never --mount "type=bind,source=$backup,target=/out" --entrypoint test $backupImage -w /out
Write-Host "Backing up the three databases to $backup"
$migrationStarted = $false
$bootstrapComplete = $false
try {
    Run-Docker compose stop web api intake-flow form-designer
    foreach ($database in @('lexdesk', 'lexdesk_workflow', 'lexdesk_forms')) {
        $tempDump = '/tmp/lexdesk-update-' + [guid]::NewGuid().ToString('N') + '.dump'
        try {
            Run-Docker compose exec -T database pg_dump -Fc -U lexdesk -d $database -f $tempDump
            Run-Docker compose exec -T database pg_restore --list $tempDump | Out-Null
            $dest = Join-Path $backup ($database + '.dump')
            Run-Docker cp ("${db}:" + $tempDump) $dest
            if ((Get-Item -LiteralPath $dest).Length -eq 0) { throw "Empty backup for $database." }
        } finally {
            Run-Docker compose exec -T database rm -f $tempDump
        }
    }
    # No writers remain. Restart the original storage containers even if an
    # archive fails, and never proceed to migration with a partial backup.
    try {
        Run-Docker stop @storageContainers
        foreach ($name in @('files','broker','keys')) {
            $src = $volumeSources[$name]
            Run-Docker run --rm --network none --pull never --read-only --mount "type=volume,source=$src,target=/source,readonly" --mount "type=bind,source=$backup,target=/out" --entrypoint tar $backupImage -C /source -cf "/out/$name.tar" .
            Run-Docker run --rm --network none --pull never --read-only --mount "type=bind,source=$backup,target=/out,readonly" --entrypoint tar $backupImage -tf "/out/$name.tar" | Out-Null
        }
    } finally {
        Run-Docker start @storageContainers
        Run-Docker compose up -d --no-deps --no-recreate --pull never --wait --wait-timeout 120 minio broker
    }
    $checksums = @(Get-ChildItem -LiteralPath $backup -Recurse -Force -File | ForEach-Object {
        [pscustomobject]@{ file=$_.FullName.Substring($backup.Length + 1); sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
    })
    $checksums | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $backup 'checksums.json') -Encoding UTF8
    if ($updated -cne $inputText) {
        $tempConfig = Join-Path $deploy ([guid]::NewGuid().ToString('N') + '.tmp')
        [IO.File]::WriteAllText($tempConfig,$updated,(New-Object Text.UTF8Encoding($false)))
        [IO.File]::Replace($tempConfig,$compose,(Join-Path $backup 'compose.pre-replace.yaml'))
    }
    $effective = Run-Docker compose config --format json | Out-String | ConvertFrom-Json
    foreach ($service in ($updatedServices + 'migrate')) {
        if ($effective.services.$service.image -ne $targets[$service]) { throw "A Compose override still points $service to a different image." }
    }
    $migrationStarted = $true
    # Only this specific .NET host failure proves that the migration code never ran.
    # Do not restart old binaries after an unknown failure or a possible schema change.
    $badRuntimeConfig = $false
    $savedPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & docker compose run -T --rm --no-deps migrate 2>&1 | ForEach-Object {
            $line = $_.ToString()
            if ($line -match 'Invalid runtimeconfig\.json \[/(?:opt/lexdesk-fresh/)?app/LexDesk\.Api\.runtimeconfig\.json\]') {
                $badRuntimeConfig = $true
            }
            Write-Host $line
        }
        $migrationExit = $LASTEXITCODE
    } finally { $ErrorActionPreference = $savedPreference }
    if ($migrationExit -ne 0) {
        if ($migrationExit -eq 147 -and $badRuntimeConfig) { $migrationStarted = $false }
        throw "docker compose run migrate failed (exit $migrationExit)."
    }
    Run-Docker compose run --rm --no-deps bootstrap
    $bootstrapComplete = $true
    # Let the existing Compose process wait for health instead of launching four
    # extra Docker clients per poll on a Windows host under memory pressure.
    Run-Docker compose up -d --no-deps --pull never --wait --wait-timeout 180 document-converter form-designer intake-flow api web
    $hasQueueMonitor = Run-Docker compose exec -T database psql -XAt -v ON_ERROR_STOP=1 -U lexdesk -d lexdesk -c "SELECT to_regclass('public.wf_worker_health') IS NOT NULL"
    if ($hasQueueMonitor -eq 't') {
        $healthy = $false
        for ($i=0; $i -lt 15; $i++) {
            & docker compose exec -T web wget --no-check-certificate -T 8 -qO /dev/null https://127.0.0.1:8443/api/health/services
            if ($LASTEXITCODE -eq 0) { $healthy=$true; break }
            Start-Sleep -Seconds 3
        }
        if (!$healthy) { throw 'Check approval worker heartbeat, suspended jobs and attachment storage. Do not rerun migration.' }
    }
    Write-Host 'LexDesk updated. Configured health checks passed.'
    Write-Host "Pre-update backups: $backup"
} catch {
    if ($bootstrapComplete) {
        throw "Migration and bootstrap completed. Service readiness is unconfirmed. Check services before retrying. Backups: $backup. $($_.Exception.Message)"
    }
    if (!$migrationStarted) {
        Copy-Item -LiteralPath (Join-Path $backup 'compose.yaml') -Destination $compose -Force
        if ($originalContainers.Count -gt 0) {
            Write-Host 'Migration did not start. Restarting the existing containers by ID.'
            Run-Docker start @originalContainers
        }
    }
    throw "Upgrade incomplete. Backups are at $backup. $($_.Exception.Message)"
}
