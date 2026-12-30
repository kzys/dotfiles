import json
import tomllib

import pytest

import install_codex

PREFERENCES = install_codex.CONFIG.read_text()


def test_replaces_preferences_and_preserves_app_state():
    current = '''# local settings
approval_policy = "never"
approvals_reviewer = "user"
sandbox_mode = "read-only"
notify = ["/local/app", "turn-ended"]

[desktop]
conversationDetailMode = "STEPS_COMMANDS"
[hooks.state."/local/hooks.json:stop:0:0"]
trusted_hash = "sha256:abc"
[profiles.manual]
approval_policy = "on-request"
'''
    updated = install_codex.update_config(current, PREFERENCES)
    assert tomllib.loads(updated) == {**tomllib.loads(current), **tomllib.loads(PREFERENCES)}
    assert current[current.index('[desktop]'):] in updated
    assert '# local settings' in updated
    assert install_codex.update_config(updated, PREFERENCES) == updated


def test_refuses_to_damage_a_multiline_value():
    current = 'notify = \'\'\'hello\napproval_policy = "never"\nworld\'\'\'\n'
    with pytest.raises(ValueError):
        install_codex.update_config(current, PREFERENCES)


def test_installs_new_config_and_keeps_file_permissions(tmp_path):
    home = tmp_path / 'codex'
    install_codex.install_config(home, '/m')
    path = home / 'config.toml'
    assert tomllib.loads(path.read_text()) == {
        **tomllib.loads(PREFERENCES), 'sandbox_workspace_write': {'writable_roots': ['/m']}}
    assert path.stat().st_mode & 0o777 == 0o600
    path.chmod(0o640)
    path.write_text('model = "example"\n')
    install_codex.install_config(home, '/m')
    assert path.stat().st_mode & 0o777 == 0o640
    assert tomllib.loads(path.read_text())['model'] == 'example'


def test_adds_a_writable_root_once():
    current = 'model = "x"\n\n[desktop]\na = 1\n'
    updated = install_codex.add_writable_root(current, '/m')
    assert tomllib.loads(updated) == {**tomllib.loads(current), 'sandbox_workspace_write': {'writable_roots': ['/m']}}
    assert install_codex.add_writable_root(updated, '/m') == updated
    assert install_codex.add_writable_root('', '/m') == '[sandbox_workspace_write]\nwritable_roots = ["/m"]\n'


def test_refuses_to_rewrite_other_writable_roots():
    current = '[sandbox_workspace_write]\nwritable_roots = ["/other"]\n'
    with pytest.raises(ValueError):
        install_codex.add_writable_root(current, '/m')


def test_hooks_each_event_in_place_of_the_old_hook():
    old = {'hooks': [{'type': 'command', 'command': '/x/bin/codex-hook'}]}
    other = {'hooks': [{'type': 'command', 'command': '/x/herdr'}]}
    updated = install_codex.add_hooks({'hooks': {'Stop': [old, other]}}, '/x/agent-hook')
    assert updated['hooks']['Stop'] == [
        other, {'hooks': [{'type': 'command', 'command': '/x/agent-hook codex Stop', 'timeout': 10}]}]
    assert install_codex.add_hooks(updated, '/x/agent-hook') == updated


def test_installs_hooks_without_any_before(tmp_path):
    install_codex.install_hooks(tmp_path)
    path = tmp_path / 'hooks.json'
    assert set(json.loads(path.read_text())['hooks']) == set(install_codex.EVENTS)
    assert path.stat().st_mode & 0o777 == 0o600
