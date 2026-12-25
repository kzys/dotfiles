import importlib.machinery
import importlib.util
import io
import pathlib
import shutil
import subprocess
import sys

import pytest

RECLAIM = pathlib.Path(__file__).resolve().parent.parent / 'bin' / 'reclaim'


def load(path):
    """Import a script that has no .py suffix."""
    loader = importlib.machinery.SourceFileLoader(path.name, str(path))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


reclaim = load(RECLAIM)


@pytest.fixture(autouse=True)
def tool(tmp_path, monkeypatch):
    """Hide the real package managers, and return a way to add a fake one."""
    path = tmp_path / 'bin'
    path.mkdir()
    for name in ('df', 'du', 'rm'):
        (path / name).symlink_to(shutil.which(name))
    monkeypatch.setenv('PATH', str(path))

    def add(name, script):
        (path / name).write_text(f'#!/bin/sh\n{script}\n')
        (path / name).chmod(0o755)

    add('pgrep', 'exit 1')
    return add


@pytest.fixture
def target(tmp_path):
    target = tmp_path / 'src' / 'target'
    target.mkdir(parents=True)
    (target / 'CACHEDIR.TAG').touch()
    return target


@pytest.fixture
def run(tmp_path):
    """Do a run and return its log."""
    def run(*dirs, **options):
        log = io.StringIO()
        reclaim.Reclaim(tmp_path, log, **options).everything([str(d) for d in dirs])
        return log.getvalue()

    return run


class TestTargets:
    def test_are_removed_and_logged(self, run, target):
        log = run(target.parent)
        assert not target.exists()
        assert f'\t{target}\n' in log
        assert f' run: rm -rf {target}\n' in log

    def test_are_kept_without_a_tag(self, run, target):
        (target / 'CACHEDIR.TAG').unlink()
        run(target.parent)
        assert target.exists()

    @pytest.mark.parametrize('name', ['.git', 'node_modules'])
    def test_are_kept_in_skipped_directories(self, run, target, name):
        parent = target.parent / name
        parent.mkdir()
        kept = target.rename(parent / 'target')
        run(target.parent)
        assert kept.exists()

    def test_are_removed_when_given_with_a_trailing_slash(self, run, target):
        run(f'{target}/')
        assert not target.exists()

    def test_are_kept_in_a_skipped_directory_given_with_a_trailing_slash(self, run, target):
        parent = target.parent / 'node_modules'
        parent.mkdir()
        kept = target.rename(parent / 'target')
        run(f'{parent}/')
        assert kept.exists()

    def test_are_kept_behind_a_symlink(self, run, target, tmp_path):
        link = tmp_path / 'link'
        link.symlink_to(target.parent)
        run(link)
        assert target.exists()

    def test_are_removed_when_the_log_cannot_be_written(self, target, tmp_path, capsys):
        class FullDisk(io.StringIO):
            def flush(self):
                raise OSError('No space left on device')

        reclaim.Reclaim(tmp_path, FullDisk()).everything([str(target.parent)])
        assert not target.exists()
        assert capsys.readouterr().err.count('cannot write the log') == 1

    def test_are_kept_while_cargo_is_running(self, run, target, tool):
        tool('pgrep', 'echo 123')
        log = run(target.parent)
        assert target.exists()
        assert ' cargo is running; ' in log


class TestCommands:
    def test_output_and_failure_are_logged_and_printed(self, run, tool, capsys):
        tool('uv', 'echo "Removed 12 files"; echo locked >&2; exit 1')
        log = run()
        got = capsys.readouterr()
        assert 'Removed 12 files\nlocked\n' in log
        assert 'Removed 12 files\nlocked\n' in got.out
        assert ' failed: uv cache clean\n' in log
        assert 'reclaim: failed: uv cache clean\n' in got.err

    def test_run_after_df_fails(self, run, tool, tmp_path):
        (tmp_path / 'bin' / 'df').unlink()
        tool('df', 'exit 1')
        tool('uv', 'echo "Removed 12 files"')
        assert 'Removed 12 files\n' in run()

    def test_go_cache_size_is_logged(self, run, tool, tmp_path):
        cache = tmp_path / 'mod'
        cache.mkdir()
        tool('go', f'[ "$1" != env ] || echo {cache}')
        assert f'\t{cache}\n' in run()


class TestLimaVMs:
    @pytest.fixture(autouse=True)
    def limactl(self, tool, tmp_path):
        """One stopped VM, whose directory the fake deletes."""
        self.dir = tmp_path / 'vm'
        self.dir.mkdir()
        tool('limactl', f'''case "$*" in
            *.Status*) echo old ;;
            *.Dir*) echo {self.dir} ;;
            "delete old") rm -r {self.dir} ;;
            esac''')

    def test_are_deleted_on_yes(self, run):
        log = run(ask=lambda question: 'Lima VM old' in question)
        assert not self.dir.exists()
        assert ' Lima VM old: ' in log

    @pytest.mark.parametrize('ask', [None, lambda question: False])
    def test_are_kept_otherwise(self, run, ask):
        run(ask=ask)
        assert self.dir.exists()

    def test_are_kept_by_a_dry_run(self, run, capsys):
        run(ask=lambda question: True, dry=True)
        assert self.dir.exists()
        assert 'would run: limactl delete old\n' in capsys.readouterr().out


class TestTrash:
    @pytest.fixture(autouse=True)
    def osascript(self, tool, tmp_path):
        self.item = tmp_path / 'thesis.txt'
        self.item.touch()
        tool('osascript', f'''case "$*" in
            *"empty trash"*) rm {self.item} ;;
            *) echo thesis.txt ;;
            esac''')

    def test_is_listed_and_emptied_on_yes(self, run):
        log = run(ask=lambda question: 'Trash' in question, macos=True)
        assert not self.item.exists()
        assert '\nthesis.txt\n' in log

    def test_is_kept_on_no(self, run):
        run(ask=lambda question: False, macos=True)
        assert self.item.exists()


class TestDocker:
    def test_stopped_containers_are_logged(self, run, tool):
        tool('docker', '''case "$*" in
            *" container ls "*) echo old-container ;;
            *" system prune "*) echo "Total reclaimed space: 1GB" ;;
            esac''')
        log = run()
        assert '\nold-container\n' in log
        assert '\nTotal reclaimed space: 1GB\n' in log

    def test_skipping_is_logged(self, run, tool):
        tool('docker', 'exit 1')
        assert ' docker is not running; skipping\n' in run()


class TestScript:
    def reclaim(self, home, *args):
        return subprocess.run(
            [sys.executable, RECLAIM, *args], check=True, capture_output=True, text=True,
            stdin=subprocess.DEVNULL, env={'HOME': str(home), 'PATH': str(home / 'bin')})

    def test_appends_to_the_log(self, tmp_path):
        self.reclaim(tmp_path)
        self.reclaim(tmp_path)
        log = tmp_path / '.local' / 'state' / 'reclaim.log'
        assert log.read_text().count(' start in ') == 2

    @pytest.mark.skipif(sys.platform == 'darwin', reason='APFS requires UTF-8 names')
    def test_logs_names_that_are_not_utf8(self, tmp_path, target):
        moved = target.parent.rename(tmp_path / 'b\udcff')
        self.reclaim(tmp_path, str(tmp_path))
        assert not (moved / 'target').exists()
        assert 'b\\udcff' in (tmp_path / '.local' / 'state' / 'reclaim.log').read_text()

    def test_dry_run_writes_and_removes_nothing(self, tmp_path, target):
        got = self.reclaim(tmp_path, '-n', str(target.parent))
        assert f'would run: rm -rf {target}\n' in got.stdout
        assert target.exists()
        assert not (tmp_path / '.local').exists()
