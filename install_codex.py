#!/usr/bin/env python3
"""Install Codex preferences and the hooks that tell herdr-project-web of
its sessions.

Codex also writes app settings and local state to config.toml, so merge
the preferences instead of linking the whole file into this repository.
"""

import argparse
import json
import os
import re
import shlex
import tempfile
import tomllib
from pathlib import Path

EVENTS = ('SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Stop')
HOOK = Path(__file__).resolve().parent / 'bin/agent-hook'
CONFIG = Path(__file__).resolve().parent / 'codex/config.toml'


def open_agents_edits(current, had_binding):
    """Yield possible text edits for the global open_agents binding."""
    if had_binding:
        assignment = r"""(open_agents|"(?:[^"\\\n]|\\.)*"|'open_agents')[ \t]*=[ \t]*"""
        for binding in re.finditer(assignment, current):
            try:
                if 'open_agents' not in tomllib.loads(binding[1] + ' = []'):
                    continue
            except tomllib.TOMLDecodeError:
                continue
            start = binding.end()
            # Let TOML decide which delimiter ends the value.
            for boundary in re.finditer(r'[,}#\n]|$', current[start:]):
                value = current[start:start + boundary.start()].rstrip(' \t')
                try:
                    tomllib.loads('binding = ' + value)
                except tomllib.TOMLDecodeError:
                    continue
                yield current[:start] + '[]' + current[start + len(value):]
                break
        return

    yield current.rstrip('\n') + ('\n\n' if current.strip() else '') + (
        '[tui.keymap.global]\nopen_agents = []\n')
    keys = ('open_agents', 'global.open_agents', 'keymap.global.open_agents',
            'tui.keymap.global.open_agents')
    yield keys[-1] + ' = []\n' + current
    for header in re.finditer(r'^[ \t]*\[[^\n]+\][ \t]*(?:#.*)?$', current, re.MULTILINE):
        end = header.end()
        for key in keys[:-1]:
            yield current[:end] + f'\n{key} = []' + (current[end:] or '\n')
    for table in re.finditer(r'\{[ \t]*', current):
        end = table.end()
        separator = '' if current[end:end + 1] == '}' else ', '
        for key in keys:
            yield current[:end] + f'{key} = []{separator}' + current[end:]


def merge_open_agents(current, expected, had_binding):
    """Apply the text edit that changes only the global open_agents binding."""
    for candidate in open_agents_edits(current, had_binding):
        try:
            if tomllib.loads(candidate) == expected:
                return candidate
        except tomllib.TOMLDecodeError:
            continue
    raise ValueError('Cannot merge tui.keymap.global.open_agents without changing other settings')


def update_config(current, preferences):
    """Merge installer preferences while preserving other TOML text."""
    expected = tomllib.loads(current)
    desired = tomllib.loads(preferences)
    tui = desired.pop('tui', None)
    if any(not isinstance(value, str) for value in desired.values()):
        raise ValueError('Codex root preferences must be strings')
    if tui is not None and tui != {'keymap': {'global': {'open_agents': []}}}:
        raise ValueError('Unsupported Codex TUI preferences')

    updated = current
    if any(expected.get(key) != value for key, value in desired.items()):
        table = re.search(r'^\s*\[', current, re.MULTILINE)
        boundary = table.start() if table else len(current)
        root, tables = current[:boundary], current[boundary:]
        for key in desired:
            root = re.sub(r'^[ \t]*' + re.escape(key) + r'[ \t]*=.*(?:\n|$)',
                          '', root, flags=re.MULTILINE)
        assignments = '\n'.join(f'{key} = {json.dumps(value, ensure_ascii=False)}'
                                for key, value in desired.items())
        updated = assignments + '\n\n' + root + tables
        expected.update(desired)
        if tomllib.loads(updated) != expected:
            raise ValueError('Cannot merge Codex root preferences without changing other settings')

    if tui is not None:
        bindings = expected.setdefault('tui', {}).setdefault('keymap', {}).setdefault('global', {})
        if bindings.get('open_agents') != []:
            had_binding = 'open_agents' in bindings
            bindings['open_agents'] = []
            updated = merge_open_agents(updated, expected, had_binding)
    return updated


def add_writable_root(current, root):
    """current with root among the sandbox's writable roots, adding the
    sandbox_workspace_write table if it is missing. Raises ValueError if
    the table exists without root, rather than rewriting it."""
    table = tomllib.loads(current).get('sandbox_workspace_write')
    if table is None:
        return current.rstrip('\n') + ('\n\n' if current.strip() else '') + (
            f'[sandbox_workspace_write]\nwritable_roots = [{json.dumps(root)}]\n')
    if root in table.get('writable_roots', []):
        return current
    raise ValueError(f'Add {root} to sandbox_workspace_write.writable_roots in config.toml')


def install_config(home, memory):
    path = home / 'config.toml'
    current = path.read_text() if path.exists() else ''
    updated = update_config(current, CONFIG.read_text())
    # Codex writes only in its project, but agents share memory outside it.
    updated = add_writable_root(updated, memory)
    if updated != current:
        home.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode='w', dir=home, delete=False) as file:
            tmp = Path(file.name)
            try:
                file.write(updated)
                file.flush()
                tmp.chmod(path.stat().st_mode if path.exists() else 0o600)
                tmp.replace(path)
            finally:
                tmp.unlink(missing_ok=True)


def add_hooks(settings, command):
    """settings with command hooked to EVENTS, passing it the agent and
    event as arguments, in place of bin/codex-hook, which it replaced."""
    hooks = dict(settings.get('hooks', {}))
    for event in EVENTS:
        run = f'{command} codex {event}'
        groups = []
        for g in hooks.get(event, []):
            kept = [h for h in g.get('hooks', []) if 'bin/codex-hook' not in h.get('command', '')]
            if kept:
                groups.append({**g, 'hooks': kept})
        if not any(h.get('command') == run for g in groups for h in g.get('hooks', [])):
            groups.append({'hooks': [{'type': 'command', 'command': run, 'timeout': 10}]})
        hooks[event] = groups
    return {**settings, 'hooks': hooks}


def install_hooks(home):
    path = home / 'hooks.json'
    settings = json.loads(path.read_text()) if path.exists() else {}
    updated = add_hooks(settings, shlex.quote(str(HOOK)))
    if updated != settings:
        tmp = path.with_suffix('.json.tmp')
        tmp.write_text(json.dumps(updated, indent=2) + '\n')
        tmp.chmod(path.stat().st_mode if path.exists() else 0o600)
        tmp.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config-only', action='store_true',
                        help='install preferences without installing hooks')
    args = parser.parse_args()
    home = Path(os.environ.get('CODEX_HOME', str(Path.home() / '.codex'))).expanduser()
    install_config(home, str(Path.home() / 'project/_memory'))
    if args.config_only:
        return
    install_hooks(home)


if __name__ == '__main__':
    main()
