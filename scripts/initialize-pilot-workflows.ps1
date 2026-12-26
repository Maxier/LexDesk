param([string]$ApiUrl='http://127.0.0.1:5177',[switch]$MatterOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$local = Join-Path $root '.local'
$credentials = @{}
# The files are protected by Windows DPAPI for the current development user.
foreach ($user in @('admin','pilot.office','pilot.finance','pilot.archive','pilot.lead.civil','pilot.lead.criminal')) {
    if ($MatterOnly -and $user -ne 'admin') { continue }
    $path = Join-Path $local "$user.xml"
    if (!(Test-Path -LiteralPath $path)) {
        if ($user -eq 'admin') { throw 'Initialize the development administrator first.' }
        $secure = ConvertTo-SecureString ([guid]::NewGuid().ToString('N')) -AsPlainText -Force
        [pscredential]::new($user,$secure) | Export-Clixml -LiteralPath $path
    }
    $credentials[$user] = (Import-Clixml -LiteralPath $path).GetNetworkCredential().Password
}
$options = if ($MatterOnly) { '--matter-only' }
$credentials | ConvertTo-Json -Compress | node --experimental-strip-types "$PSScriptRoot/initialize-pilot-workflows.mjs" $ApiUrl $options
if ($LASTEXITCODE) {throw 'Pilot workflow setup failed.'}
