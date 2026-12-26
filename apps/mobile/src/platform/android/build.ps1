param(
    [string]$ServerUrl = '',
    [string]$SdkPath = $env:ANDROID_HOME,
    [string]$JdkPath = $env:JAVA_HOME,
    [string]$CustomerCertificate,
    [string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$mobile = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$repository = (Resolve-Path (Join-Path $mobile '../..')).Path
if (!$SdkPath) { $SdkPath = "${env:ProgramFiles(x86)}/Android/android-sdk" }
if (!$JdkPath) {
    $jdk = Get-ChildItem "$env:ProgramFiles/Android/openjdk" -Directory | Sort-Object Name -Descending | Select-Object -First 1
    $JdkPath = $jdk.FullName
}
$tools = Get-ChildItem (Join-Path $SdkPath 'build-tools') -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
$android = (Resolve-Path (Join-Path $SdkPath 'platforms/android-35/android.jar')).Path
if (!$OutputDirectory) { $OutputDirectory = Join-Path $repository 'release/android' }
$outputDir = (New-Item -Force -ItemType Directory $OutputDirectory).FullName
$manifest = [xml](Get-Content -LiteralPath "$PSScriptRoot/AndroidManifest.xml" -Raw)
$version = $manifest.DocumentElement.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')
$output = Join-Path $outputDir "LesDesk-$version-preview.apk"
$resources = Join-Path $PSScriptRoot 'res'
$priorJava = $env:JAVA_HOME
$priorMode = $env:VITE_LESDESK_ANDROID
$priorOutput = $env:UNI_OUTPUT_DIR
function Run($program, [string[]]$arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "Build tool failed ($LASTEXITCODE): $program" }
}
$stage = (New-Item -ItemType Directory (Join-Path ([IO.Path]::GetTempPath()) ('lesdesk-apk-'+[guid]::NewGuid()))).FullName
try {
    if ($CustomerCertificate) {
        if ($ServerUrl -and $ServerUrl -notmatch '^https://') { throw '客户证书包的预设地址须使用 HTTPS。' }
        $certPath = (Resolve-Path -LiteralPath $CustomerCertificate).Path
        $bytes = [IO.File]::ReadAllBytes($certPath)
        $pem = [Text.Encoding]::UTF8.GetString($bytes).Trim().TrimStart([char]0xFEFF)
        if ($pem.StartsWith('-----BEGIN')) {
            $block = [regex]::Match($pem, '\A-----BEGIN CERTIFICATE-----\s*([a-zA-Z0-9+/=\s]+?)\s*-----END CERTIFICATE-----\z')
            if (!$block.Success) { throw '请选择单张 X.509 公钥证书（PEM 或 DER）。' }
            $bytes = [Convert]::FromBase64String($block.Groups[1].Value)
        }
        if ([Security.Cryptography.X509Certificates.X509Certificate2]::GetCertContentType($bytes) -ne 'Cert') {
            throw '请选择 X.509 公钥证书（PEM 或 DER）。'
        }
        $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes)
        try {
            $publicDer = $cert.RawData
            $resources = Join-Path $stage 'res'
            Copy-Item -LiteralPath "$PSScriptRoot/res" -Destination $resources -Recurse
            New-Item -ItemType Directory "$resources/raw" | Out-Null
            [IO.File]::WriteAllBytes("$resources/raw/customer_ca.der", $publicDer)
            $configPath = "$resources/xml/network_security_config.xml"
            $config = [xml](Get-Content -LiteralPath $configPath -Raw)
            $config.SelectSingleNode('//base-config').SetAttribute('cleartextTrafficPermitted','false')
            $trust = $config.CreateElement('certificates')
            $trust.SetAttribute('src','@raw/customer_ca')
            $null = $config.SelectSingleNode('//trust-anchors').AppendChild($trust)
            $config.Save($configPath)
            $fingerprint = (Get-FileHash -LiteralPath "$resources/raw/customer_ca.der" -Algorithm SHA256).Hash
            $output = Join-Path $outputDir "LesDesk-$version-customer-$($fingerprint.Substring(0,16)).apk"
        } finally { $cert.Dispose() }
    }
    $env:JAVA_HOME = $JdkPath
    $env:VITE_LESDESK_ANDROID = '1'
    $env:UNI_OUTPUT_DIR = "$stage/assets/ui"
    Run 'npm.cmd' @('--prefix', $mobile, 'run', 'build:h5')
    if (!(Test-Path "$stage/assets/ui/index.html")) { throw 'Mobile UI build is missing.' }
    [IO.File]::WriteAllText("$stage/assets/server.txt", $ServerUrl, [Text.UTF8Encoding]::new($false))
    New-Item -ItemType Directory "$stage/classes","$stage/dex" | Out-Null
    Run "$($tools.FullName)/aapt2.exe" @('compile','--dir',$resources,'-o',"$stage/resources.zip")
    Run "$($tools.FullName)/aapt2.exe" @('link','-o',"$stage/base.apk",'-I',$android,'--manifest',"$PSScriptRoot/AndroidManifest.xml","$stage/resources.zip")
    Run "$JdkPath/bin/javac.exe" @('--release','8','-encoding','UTF-8','-classpath',$android,'-d',"$stage/classes","$PSScriptRoot/DeskActivity.java")
    Run "$JdkPath/bin/jar.exe" @('cf',"$stage/classes.jar",'-C',"$stage/classes",'.')
    Run "$JdkPath/bin/java.exe" @('-cp',"$($tools.FullName)/lib/d8.jar",'com.android.tools.r8.D8','--min-api','26','--lib',$android,'--output',"$stage/dex","$stage/classes.jar")
    # jar uses Android's forward-slash ZIP names for nested assets on Windows.
    Run "$JdkPath/bin/jar.exe" @('uf',"$stage/base.apk",'-C',$stage,'assets','-C',"$stage/dex",'classes.dex')
    Run "$($tools.FullName)/zipalign.exe" @('-f','4',"$stage/base.apk","$stage/aligned.apk")

    $signDir = (New-Item -Force -ItemType Directory "$env:LOCALAPPDATA/LesDesk/preview-signing").FullName
    $store = Join-Path $signDir 'preview.p12'
    $secret = Join-Path $signDir 'password.dpapi'
    if (!(Test-Path $secret)) {
        if (Test-Path $store) { throw "Preview signing password missing: $secret" }
        $random = [byte[]]::new(32)
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($random) } finally { $rng.Dispose() }
        ConvertTo-SecureString ([Convert]::ToBase64String($random)) -AsPlainText -Force |
            ConvertFrom-SecureString | Set-Content -LiteralPath $secret
    }
    $secure = Get-Content -Raw -LiteralPath $secret | ForEach-Object { ConvertTo-SecureString $_.Trim() }
    $env:LESDESK_PREVIEW_SIGNING = [Net.NetworkCredential]::new('', $secure).Password
    if (!(Test-Path $store)) {
        Run "$JdkPath/bin/keytool.exe" @('-genkeypair','-keystore',$store,'-storetype','PKCS12','-alias','lesdesk-preview','-storepass:env','LESDESK_PREVIEW_SIGNING','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=LesDesk Internal Preview')
    }
    $signer = "$($tools.FullName)/lib/apksigner.jar"
    Run "$JdkPath/bin/java.exe" @('-jar',$signer,'sign','--ks',$store,'--ks-pass','env:LESDESK_PREVIEW_SIGNING','--v4-signing-enabled','false','--out',"$stage/signed.apk","$stage/aligned.apk")
    Run "$JdkPath/bin/java.exe" @('-jar',$signer,'verify','--verbose',"$stage/signed.apk")
    # An extraction on Windows can hide malformed separators. Check the signed APK itself.
    $archive = [IO.Compression.ZipFile]::OpenRead("$stage/signed.apk")
    try {
        foreach ($file in Get-ChildItem -LiteralPath "$stage/assets" -Recurse -File) {
            $name = $file.FullName.Substring($stage.Length + 1).Replace('\','/')
            $entry = $archive.GetEntry($name)
            if (!$entry -or $entry.Length -ne $file.Length) { throw "Missing or incomplete APK asset: $name" }
        }
    } finally { $archive.Dispose() }
    Copy-Item -LiteralPath "$stage/signed.apk" -Destination $output -Force
    Get-Item $output | Select-Object FullName,Length
} finally {
    Remove-Item Env:LESDESK_PREVIEW_SIGNING -ErrorAction SilentlyContinue
    $env:UNI_OUTPUT_DIR = $priorOutput
    $env:VITE_LESDESK_ANDROID = $priorMode
    $env:JAVA_HOME = $priorJava
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
    $target = (Resolve-Path -LiteralPath $stage).Path
    if ($target.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path $target -Leaf) -match '^lesdesk-apk-[0-9a-f-]{36}$') {
        Remove-Item -LiteralPath $target -Recurse -Force
    }
}
