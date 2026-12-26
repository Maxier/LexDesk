#!/usr/bin/python3 -I
"""Root-owned, forced SSH command for the existing lexdesk-demo Compose project only."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time

ROOT = Path('/opt/lexdesk-demo')
STATE = Path('/var/lib/lexdesk-demo-deploy')
OVERRIDE = ROOT / 'compose.override.yaml'
WORKERS = ('intake-flow', 'form-designer', 'document-converter')
APPS = ('api', 'web', 'mobile', *WORKERS)
DATABASES = ('lexdesk', 'lexdesk_forms', 'lexdesk_workflow')
REQUIRED = ('api/LexDesk.Api.dll', 'web/index.html', 'mobile/index.html',
            'intake-flow/classes/lexdesk/IntakeService.class', 'form-designer/server.mjs',
            'document-converter/converter.py')
# Upgrading the host runtimes or the bootstrap SQL requires a separately reviewed installation.
RUNTIME_HASH = '2dfc93b8d55bb1e5ed2c342387ba2a9153f22f76ea388fb4046d2d0b92d2f1da'
MAX_ARCHIVE = 256 * 1024**2
MAX_EXPANDED = 768 * 1024**2
MARKER = '# Managed by lexdesk-demo-deploy\n'


def parse_command(command):
    match = re.fullmatch(r'deploy ([0-9a-f]{40}) ([0-9a-f]{64})', command)
    if not match:
        raise ValueError('Only a versioned deployment is allowed')
    return match.groups()


def receive(stream, archive, expected):
    total = 0
    digest = hashlib.sha256()
    with archive.open('xb') as out:
        while chunk := stream.read(1024 * 1024):
            total += len(chunk)
            if total > MAX_ARCHIVE:
                raise ValueError('Archive too large')
            digest.update(chunk)
            out.write(chunk)
    if digest.hexdigest() != expected:
        raise ValueError('Archive checksum mismatch')


def unpack(archive, dest, sha):
    # Never extract metadata, links, devices, privileged flags or configuration from CI.
    size = 0
    with tarfile.open(archive, 'r|gz') as tar:
        for count, member in enumerate(tar, 1):
            path = PurePosixPath(member.name)
            if (not path.parts or path.is_absolute() or '..' in path.parts or '\\' in member.name
                    or (path.parts[0] not in APPS and str(path) != 'runtimes.sha256')
                    or member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE, tarfile.DIRTYPE)):
                raise ValueError('Unexpected archive entry')
            size += member.size
            if count > 40000 or size > MAX_EXPANDED or member.size < 0:
                raise ValueError('Expanded archive exceeds limits')
            target = dest.joinpath(*path.parts)
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as source, target.open('xb') as output:
                shutil.copyfileobj(source, output)
            target.chmod(0o644)
    for directory, _, _ in os.walk(dest):
        Path(directory).chmod(0o755)
    if any(not (dest / name).is_file() or not (dest / name).stat().st_size for name in REQUIRED):
        raise ValueError('Incomplete application')
    if (dest / 'web/version.json').read_bytes() != ('{"commit":"' + sha + '"}\n').encode():
        raise ValueError('Unexpected revision')
    with (dest / 'runtimes.sha256').open('rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != RUNTIME_HASH:
            raise ValueError('Runtime or bootstrap change requires a host upgrade')


def override(release):
    services = {
        'web': {'volumes': [f'{release}/{part}:/srv/www/{part}:ro' for part in ('web', 'mobile')]},
        'migrate': {'volumes': [f'{release}/api:/app:ro']},
    }
    for service in ('api', *WORKERS):
        services[service] = {'volumes': [f'{release}/{service}:/app:ro']}
    return MARKER + json.dumps({'services': services}) + '\n'


def compose(*args, stdin=None, stdout=None, timeout=180):
    return subprocess.run(
        ['docker', 'compose', '--project-name', 'lexdesk-demo', *args],
        cwd=ROOT, check=True, timeout=timeout,
        stdin=subprocess.DEVNULL if stdin is None else stdin,
        stdout=stdout, stderr=None)


def backup(folder):
    folder.mkdir(mode=0o700)
    for name in ('.env', 'compose.yaml', OVERRIDE.name, 'site.conf', 'conversion-gateway.conf'):
        if (ROOT / name).is_file():
            shutil.copyfile(ROOT / name, folder / name)
    for db in DATABASES:
        dump = folder / (db + '.dump')
        with dump.open('xb') as out:
            compose('exec', '-T', 'database', 'pg_dump', '-Fc', '-U', 'lexdesk', db, stdout=out)
        with dump.open('rb') as source:
            compose('exec', '-T', 'database', 'pg_restore', '--list', stdin=source, stdout=subprocess.DEVNULL)
    # The existing object store and Data Protection volumes are never replaced by this command.


def start():
    compose('up', '-d', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '110',
            *WORKERS, 'conversion-gateway', 'api', 'web')


def probe(sha):
    # Check the live Nginx listener on the same host. The GitHub job verifies public TLS separately.
    for path in ('/', '/mobile/', '/api/health/ready', '/api/health/services', '/version.json'):
        response = compose('exec', '-T', 'web', 'wget', '-qO-', '--no-check-certificate',
                           'https://127.0.0.1:8443' + path, stdout=subprocess.PIPE, timeout=25).stdout
        if not response or (path == '/version.json' and json.loads(response).get('commit') != sha):
            raise RuntimeError('Unexpected live response')
        if path == '/api/health/services' and json.loads(response).get('status') != 'ready':
            raise RuntimeError('Service health check failed')
    for service in (*WORKERS, 'conversion-gateway', 'api', 'web'):
        cid = compose('ps', '--status', 'running', '-q', service, stdout=subprocess.PIPE).stdout.strip()
        if not cid or subprocess.check_output(['docker', 'inspect', '-f', '{{.RestartCount}}', cid.decode()]).strip() != b'0':
            raise RuntimeError('Service failed to stay running')


def replace_override(data):
    if data is None:
        OVERRIDE.unlink(missing_ok=True)
    else:
        with tempfile.NamedTemporaryFile(mode='w', dir=ROOT, delete=False) as temp:
            temp.write(data)
        os.replace(temp.name, OVERRIDE)


def deploy(release, sha):
    previous = OVERRIDE.read_text() if OVERRIDE.exists() else None
    if previous is not None and not previous.startswith(MARKER):
        raise RuntimeError('Unmanaged Compose override')
    if any((ROOT / name).exists() for name in ('compose.override.yml', 'compose.yml')):
        raise RuntimeError('Ambiguous Compose configuration')
    compose('config', '--quiet')
    if compose('ps', '-q', '--status', 'running', 'database', stdout=subprocess.PIPE).stdout.strip() != \
            subprocess.check_output(['docker', 'inspect', '-f', '{{.Id}}', 'lexdesk-demo-database-1']).strip():
        raise RuntimeError('Unexpected demo database')
    try:
        compose('stop', 'web', 'api', 'intake-flow', 'form-designer')
        backup(release.parent / 'backup')
        replace_override(override(release))
        compose('config', '--quiet')
        for task in ('migrate', 'split', 'bootstrap'):
            compose('run', '--rm', '--no-deps', '-T', task)
        start()
        time.sleep(8)
        probe(sha)
    except BaseException:
        # Never overwrite live databases automatically. Keep dumps and diagnostics for recovery.
        replace_override(previous)
        start()
        raise


def main():
    import fcntl
    sha, digest = parse_command(sys.argv[1] if len(sys.argv) == 2 else '')
    if os.geteuid() != 0 or ROOT.resolve() != ROOT or not (ROOT / 'compose.yaml').is_file():
        raise SystemExit('Missing demo host')
    os.umask(0o077)
    os.environ.clear()
    os.environ.update(PATH='/usr/sbin:/usr/bin:/sbin:/bin', HOME='/root', LANG='C.UTF-8')
    STATE.mkdir(mode=0o700, exist_ok=True)
    with (STATE / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if shutil.disk_usage(STATE).free < 3 * 1024**3:
            raise SystemExit('Insufficient free disk space')
        folder = Path(tempfile.mkdtemp(prefix=sha + '-', dir=STATE))
        archive = folder / 'build.tar.gz'
        release = folder / 'app'
        release.mkdir()
        try:
            signal.alarm(360)
            receive(sys.stdin.buffer, archive, digest)
            signal.alarm(0)
            unpack(archive, release, sha)
            archive.unlink()
        except BaseException:
            shutil.rmtree(folder)
            raise
        # Keep the transaction running even if the SSH client disappears after upload.
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        with (folder / 'deploy.log').open('ab') as log:
            saved = os.dup(1)
            os.dup2(log.fileno(), 1)
            os.dup2(log.fileno(), 2)
            try:
                deploy(release, sha)
                (folder / 'ok').touch()
            except BaseException:
                os.write(saved, b'Deployment failed. Review the host log and database backups.\n')
                raise
            os.write(saved, f'Verified demo {sha}\n'.encode())


if __name__ == '__main__':
    main()
