import pathlib
import shutil
import subprocess

import pytest

RECLAIM = pathlib.Path(__file__).resolve().parent.parent / 'bin' / 'reclaim'

TOOLS = ['awk', 'date', 'df', 'dirname', 'du', 'find', 'mkdir', 'rm',
         'sleep', 'tail', 'tee', 'test', 'uname']


@pytest.fixture
def reclaim(tmp_path):
    """Run reclaim where it can't reach the real caches or package managers."""
    path = tmp_path / 'bin'
    path.mkdir()
    for tool in TOOLS:
        (path / tool).symlink_to(shutil.which(tool))
    # A running cargo would make reclaim skip target directories.
    (path / 'pgrep').symlink_to(shutil.which('false'))
    uv = path / 'uv'
    uv.write_text('#!/bin/sh\necho "Removed 12 files"\necho "locked" >&2\nexit 1\n')
    uv.chmod(0o755)

    def run(*args):
        return subprocess.run(
            [RECLAIM, *args], check=True, capture_output=True, text=True,
            stdin=subprocess.DEVNULL, cwd=tmp_path,
            env={'HOME': str(tmp_path), 'PATH': str(path)})

    return run


@pytest.fixture
def target(tmp_path):
    target = tmp_path / 'src' / 'target'
    target.mkdir(parents=True)
    (target / 'CACHEDIR.TAG').touch()
    return target


@pytest.fixture
def log(tmp_path):
    return tmp_path / '.local' / 'state' / 'reclaim.log'


class TestLog:
    def test_names_removed_directories(self, reclaim, target, log):
        reclaim(str(target.parent))
        assert not target.exists()
        assert f'run: rm -rf {target}\n' in log.read_text()

    def test_has_the_output_and_failure_of_each_command(self, reclaim, log):
        got = reclaim()
        output = 'Removed 12 files\nlocked\n'
        assert output in log.read_text()
        assert output in got.stdout
        assert ' failed: uv cache clean\n' in log.read_text()
        assert 'reclaim: failed: uv cache clean\n' in got.stderr

    def test_says_why_target_directories_were_kept(self, reclaim, target, log):
        pgrep = target.parent.parent / 'bin' / 'pgrep'
        pgrep.unlink()
        pgrep.symlink_to(shutil.which('true'))
        reclaim(str(target.parent))
        assert target.exists()
        assert ' cargo is running; ' in log.read_text()

    def test_keeps_earlier_runs(self, reclaim, log):
        reclaim()
        reclaim()
        assert log.read_text().count(' start in ') == 2

    def test_is_not_written_by_a_dry_run(self, reclaim, target, log):
        reclaim('-n', str(target.parent))
        assert target.exists()
        assert not log.exists()
