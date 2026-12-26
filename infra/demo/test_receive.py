"""Offline tests. No access to a Docker daemon or SSH credentials is needed."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from unittest.mock import patch

import receive as app

SHA = 'a' * 40
DIGEST = '1' * 64


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.archive = self.root / 'build.tar.gz'
        self.release = self.root / 'app'
        self.release.mkdir()
        for key, value in [('ROOT', self.root), ('OVERRIDE', self.root / 'compose.override.yaml')]:
            mock = patch.object(app, key, value)
            mock.start()
            self.addCleanup(mock.stop)

    def test_lexdesk_project_path_and_database_guard(self):
        self.assertEqual(app.PROJECT, 'lexdesk')
        self.assertEqual(app.STATE, Path('/var/lib/lexdesk-deploy'))
        self.assertEqual(app.MARKER, '# Managed by lexdesk-deploy\n')
        ready = subprocess.CompletedProcess([], 0, stdout=b'current-id')
        with (patch.object(app.subprocess, 'run', return_value=ready) as run,
              patch.object(app.subprocess, 'check_output', return_value=b'different-id') as inspect,
              self.assertRaisesRegex(RuntimeError, 'Unexpected.*database')):
            app.deploy(self.release, SHA)
        for call in run.call_args_list:
            self.assertEqual(call.args[0][:4], ['docker', 'compose', '--project-name', 'lexdesk'])
            self.assertNotIn('stop', call.args[0])
        self.assertEqual(inspect.call_args.args[0][-1], 'lexdesk-database-1')

    def test_accept_only_complete_deploy_commands(self):
        command = f'deploy {SHA} {DIGEST}'
        self.assertEqual(app.parse_command(command), (SHA, DIGEST))
        for value in ('', 'bash', 'deploy main', command + '\n', command + ' extra', command[:-1]):
            with self.subTest(value=value), self.assertRaises(ValueError):
                app.parse_command(value)

    def test_verify_bytes_before_extraction(self):
        with self.assertRaises(ValueError):
            app.receive(io.BytesIO(b'damaged'), self.archive, DIGEST)
        with patch.object(app, 'MAX_ARCHIVE', 1), self.assertRaises(ValueError):
            app.receive(io.BytesIO(b'large'), self.root / 'overflow', DIGEST)

    def test_legacy_stream_still_checks_digest(self):
        payload = b'\x1f\x8btest'
        app.fetch(io.BufferedReader(io.BytesIO(payload)), self.archive, hashlib.sha256(payload).hexdigest())
        self.assertEqual(self.archive.read_bytes(), payload)

    def request(self, data, url=None):
        url = url or 'https://productionresultssa12.blob.core.windows.net/actions-results/a/b/artifacts/c.zip?sig=test'
        line = f'pull {hashlib.sha256(data).hexdigest()} {len(data)} {url}\n'.encode()
        return io.BufferedReader(io.BytesIO(line))

    def test_reject_bad_origin_or_oversized_request_before_connecting(self):
        valid = 'productionresultssa12.blob.core.windows.net'
        bad = ('http://' + valid, 'https://evil.' + valid, 'https://' + valid + '@example.com',
               'https://' + valid + ':8443', 'https://127.0.0.1', 'https://' + valid + '/other')
        with patch.object(app, 'download') as download:
            for base in bad:
                with self.subTest(base=base), self.assertRaises(ValueError):
                    app.fetch(self.request(b'x', base + '/actions-results/a/artifacts/c.zip?sig=x'), self.archive, DIGEST)
            with patch.object(app, 'MAX_ARCHIVE', 1), self.assertRaises(ValueError):
                app.fetch(self.request(b'xx'), self.archive, DIGEST)
            download.assert_not_called()

    def test_pull_verifies_both_archives(self):
        raw = io.BytesIO()
        payload = b'compressed app'
        with zipfile.ZipFile(raw, 'w') as z:
            z.writestr('demo-linux-x64.tar.gz', payload)
            z.writestr('mp-weixin.zip', b'unused')
        data = raw.getvalue()
        with patch.object(app, 'download', side_effect=lambda *args: args[-1].write_bytes(data)):
            with self.assertRaisesRegex(ValueError, 'checksum'):
                app.fetch(self.request(b'x' * len(data)), self.archive, DIGEST)
            self.assertFalse(self.archive.exists())
            with self.assertRaisesRegex(ValueError, 'checksum'):
                app.fetch(self.request(data), self.root / 'bad', DIGEST)
            app.fetch(self.request(data), self.archive, hashlib.sha256(payload).hexdigest())
        self.assertEqual(self.archive.read_bytes(), payload)
        self.assertFalse((self.root / 'mp-weixin.zip').exists())

    def test_retry_failed_range_and_preserve_order(self):
        data = b'abcdefghijklmn'
        seen = []
        def part(host, path, start, end, size):
            seen.append(start)
            if start == 4 and seen.count(4) == 1:
                raise TimeoutError()
            return data[start:end+1]
        with (patch.object(app, 'PART_SIZE', 4), patch.object(app, 'read_part', side_effect=part),
              patch.object(app.time, 'sleep')):
            app.download('host', '/x', len(data), self.archive)
        self.assertEqual(self.archive.read_bytes(), data)
        self.assertEqual(sorted(seen), [0, 4, 4, 8, 12])

    def test_no_redirect_invalid_range_or_truncation(self):
        with patch.object(app, 'HTTPSConnection') as connect:
            response = connect.return_value.getresponse.return_value
            for status, header, body in ((302, None, b''), (200, None, b'xx'),
                                         (206, 'bytes 2-3/4', b'xx'), (206, 'bytes 0-1/4', b'x')):
                response.status = status
                response.getheader.return_value = header
                response.read.return_value = body
                with self.subTest(status=status), self.assertRaises(OSError):
                    app.read_part('host', '/x', 0, 1, 4)
        self.assertEqual(connect.call_count, 4)

    def archive_release(self, extra=None):
        files = {name: b'example' for name in app.REQUIRED}
        files['web/version.json'] = ('{"commit":"' + SHA + '"}\n').encode()
        files['runtimes.sha256'] = b'approved'
        with tarfile.open(self.archive, 'w:gz') as tar:
            if extra:
                tar.addfile(extra)
            for name, content in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(content)
                tar.addfile(info, io.BytesIO(content))

    def test_deployable_package(self):
        self.archive_release()
        with patch.object(app, 'RUNTIME_HASH', hashlib.sha256(b'approved').hexdigest()):
            app.unpack(self.archive, self.release, SHA)
        overrides = json.loads(app.override(self.release).removeprefix(app.MARKER))
        self.assertEqual(set(overrides['services']), {'api', 'web', 'migrate', *app.WORKERS})
        for service in overrides['services'].values():
            self.assertTrue(all(x.endswith(':ro') for x in service['volumes']))

    def test_reject_unreviewed_runtime(self):
        self.archive_release()
        with self.assertRaisesRegex(ValueError, 'host upgrade'):
            app.unpack(self.archive, self.release, SHA)

    def test_reject_unsafe_paths_and_links(self):
        for name in ('web/../../outside', '/absolute', 'compose.yaml', 'api/link'):
            info = tarfile.TarInfo(name)
            if name == 'api/link':
                info.type = tarfile.SYMTYPE
                info.linkname = '/etc'
            self.archive_release(info)
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'Unexpected archive'):
                app.unpack(self.archive, self.release, SHA)
        self.assertFalse((self.root / 'outside').exists())

    def test_failed_probe_restores_previous_mounts(self):
        previous = app.override(self.root / 'previous')
        app.replace_override(previous)
        ready = subprocess.CompletedProcess([], 0, stdout=b'demo-id')
        with (patch.object(app, 'compose', return_value=ready) as compose,
              patch.object(app.subprocess, 'check_output', return_value=b'demo-id'),
              patch.object(app, 'backup') as backup, patch.object(app, 'start') as start,
              patch.object(app.time, 'sleep'), patch.object(app, 'probe', side_effect=RuntimeError('unhealthy')),
              self.assertRaisesRegex(RuntimeError, 'unhealthy')):
            app.deploy(self.release, SHA)
        self.assertEqual(app.OVERRIDE.read_text(), previous)
        self.assertEqual(start.call_count, 2)
        backup.assert_called_once()
        self.assertIn(('run', '--rm', '--no-deps', '-T', 'migrate'), [c.args for c in compose.call_args_list])

    def test_backup_error_prevents_migrations(self):
        ready = subprocess.CompletedProcess([], 0, stdout=b'demo-id')
        with (patch.object(app, 'compose', return_value=ready) as compose,
              patch.object(app.subprocess, 'check_output', return_value=b'demo-id'),
              patch.object(app, 'backup', side_effect=OSError('no space')), patch.object(app, 'start'),
              self.assertRaises(OSError)):
            app.deploy(self.release, SHA)
        self.assertNotIn('run', [c.args[0] for c in compose.call_args_list])
        self.assertFalse(app.OVERRIDE.exists())


if __name__ == '__main__':
    unittest.main()
