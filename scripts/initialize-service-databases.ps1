param([Parameter(Mandatory)][string]$BusinessDatabase,
      [Parameter(Mandatory)][string]$WorkflowDatabase,
      [Parameter(Mandatory)][string]$FormDatabase)
$ErrorActionPreference='Stop'
$compose=@('compose','--env-file','.local/postgres.env','-f','infra/compose.yaml')
docker @compose cp services/form-designer/schema.sql database:/tmp/lexdesk-form-schema.sql | Out-Null
if ($LASTEXITCODE) { throw 'Unable to stage the form schema.' }
# Stream with LF even on a Windows checkout.
(Get-Content infra/split-databases.sh -Raw).Replace("`r","") | docker @compose exec -T database sh -c 'tr -d "\r" | sh -s -- "$@"' sh $BusinessDatabase $WorkflowDatabase $FormDatabase
if ($LASTEXITCODE) { throw 'Service database migration failed.' }

