#!/usr/bin/env bash
# Package only build outputs from this CI job. No env files, deployment scripts or Docker sockets.
set -euo pipefail
cd "$(dirname "$0")/.."
sha=$(git rev-parse --verify HEAD)
[[ $sha == "$GITHUB_SHA" ]]
stage=$(mktemp -d "$PWD/.local/lexdesk.XXXXXXXX")
out="$PWD/.local/release"
mkdir "$out"
test -s .local/qa-web/index.html
test -s .local/qa-mp/app.json
cp -r .local/qa-web "$stage/web"
node scripts/stamp-web-release.mjs "$stage/web" "$sha"
UNI_OUTPUT_DIR="$stage/mobile" npm --prefix apps/mobile run build:h5 -- --base /mobile/
grep -q 'src="/mobile/assets/' "$stage/mobile/index.html"
node scripts/stamp-web-release.mjs "$stage/mobile" "$sha"
dotnet publish server/LexDesk.Api/LexDesk.Api.csproj -c Release -r linux-x64 --self-contained false \
    -p:UseAppHost=false -p:DebugSymbols=false -p:DebugType=None -o "$stage/api"
test -s "$stage/api/LexDesk.Api.dll"
# Reuse the runtimes on the host. Copy the actual workers built and tested in this job.
for service in intake-flow form-designer document-converter; do
    cid=$(docker create "lexdesk-dev-$service")
    trap 'docker rm "$cid" >/dev/null' EXIT
    mkdir "$stage/$service"
    docker cp "$cid:/app/." "$stage/$service/"
    docker rm "$cid" >/dev/null
    trap - EXIT
done
test -s "$stage/intake-flow/classes/lexdesk/IntakeService.class"
test -s "$stage/form-designer/server.mjs"
test -s "$stage/document-converter/converter.py"
sha256sum services/{intake-flow,form-designer,document-converter}/Dockerfile \
    infra/split-databases.sh services/form-designer/schema.sql infra/offline/bootstrap.cjs > "$stage/runtimes.sha256"
if find "$stage" \( -type l -o -name '.env*' -o -name '*.pfx' -o -name '*.key' -o -name '*.pem' \) -print -quit | grep -q .; then
    echo 'Unexpected link or sensitive file in build outputs.' >&2
    exit 1
fi
tar -C "$stage" -czf "$out/demo-linux-x64.tar.gz" web mobile api intake-flow form-designer document-converter runtimes.sha256
# Validate the actual payload with the same parser and runtime policy as the host.
python3 -B - "$out/demo-linux-x64.tar.gz" "$sha" <<'PY'
import sys, tempfile
from pathlib import Path
sys.path.insert(0, 'infra/demo')
from receive import unpack
with tempfile.TemporaryDirectory() as work:
    unpack(Path(sys.argv[1]), Path(work), sys.argv[2])
PY
(cd .local/qa-mp && zip -qr "$out/mp-weixin.zip" .)
(cd "$out" && sha256sum demo-linux-x64.tar.gz mp-weixin.zip > SHA256SUMS && sha256sum -c SHA256SUMS)
