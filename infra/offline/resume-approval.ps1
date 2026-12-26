#Requires -Version 5.1
# Run on the deployment host after resolving the recorded worker error.
param(
    [Parameter(Mandatory=$true)][string]$DeploymentDir,
    [Parameter(Mandatory=$true)][guid]$RequestId
)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $DeploymentDir
try {
    $sql = "UPDATE wf_intake_command SET suspended_at=NULL, retry_at=NULL, attempts=0 WHERE id='$RequestId'::uuid AND suspended_at IS NOT NULL AND finished_at IS NULL RETURNING id"
    $actual = & docker compose exec -T database psql -XAtq -v ON_ERROR_STOP=1 -U lexdesk -d lexdesk -c $sql
    if ($LASTEXITCODE -ne 0) { throw 'Could not resume the suspended command.' }
    if ($actual -ne $RequestId.ToString()) { throw 'No matching suspended command. No changes made.' }
    Write-Host "Resumed existing command $actual. Check its final status before any further intervention."
} finally { Pop-Location }
