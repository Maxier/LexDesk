"""Offline tests. No access to a Docker daemon or SSH credentials is needed."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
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
