# dotfiles

This is my configuration files from day-to-day computers to
[GitHub Codespaces](https://docs.github.com/en/codespaces/setting-your-user-preferences/personalizing-github-codespaces-for-your-account).

```
./install.sh
sudo ansible-playbook root.yml
ansible-playbook user.yml
```

`install.sh` links dotfiles into place, so edits apply right away. The
playbooks copy `files/` and set up services and packages, so rerun them
after changing anything there.

## Atlassian keep-alive

Jira/Confluence Cloud accounts get deactivated from inactivity. `atlassian_keepalive.py`
pings both APIs daily via a systemd user timer (`atlassian-keepalive.service`/`.timer`),
set up by `user.yml`.

Credentials are kept **out of this repo**, in `~/.config/atlassian-keepalive.env`
(mode 600, plain `VAR=value` lines):

```
ATLASSIAN_DOMAIN=mycompany       # subdomain only, e.g. "mycompany" for mycompany.atlassian.net
ATLASSIAN_EMAIL=you@example.com
ATLASSIAN_API_TOKEN=...          # from https://id.atlassian.com/manage-profile/security/api-tokens
```

`user.yml` enables the timer only when this file exists, so rerun it after
creating the file.

Manual run / check status:

```bash
systemctl --user start atlassian-keepalive.service
journalctl --user -u atlassian-keepalive.service -n 20
systemctl --user list-timers atlassian-keepalive.timer
```

On servers/headless machines, run `loginctl enable-linger $USER` so the user timer
fires without an active login session.

## Herdr agent selection

The `default-agent` file selects the default for `hp`, the project picker,
and `cdc`. Change its single line to `claude` or `codex`; new requests read
it without restarting the server. Choose another agent explicitly:

```sh
hp --agent claude
hp --agent claude --resume <session-id>
cdc --agent claude
```

The Herdr app's project picker lists Claude and Codex sessions together,
newest first, labeled with their agent. Selecting a saved session resumes it
with its own agent; selecting a running session focuses its pane. Tab and
Shift+Tab switch the agent for the selected row. On a session, another agent
starts a new session that reads the old one's transcript and takes over from
it, leaving the old one as it is. A Codex session shows as running only if
`hp` or the picker started it and, for a new one, its hooks below are trusted
and it got a message; plain `codex` shares a server that hides which terminal
runs what. Other `hp` arguments pass
through to the selected agent. Use `--` before arguments that should bypass
`hp`'s parser.

Run `./install_codex.py` (Python 3.11+) once to install bin/agent-hook;
`install.sh` also does this when Codex is available. In Codex, use `/hooks` to
review and trust the installed hooks.
`codex/config.toml` holds reusable Codex preferences, which the installer
merges into `~/.codex/config.toml`, preserving app settings. Run
`./install_codex.py --config-only` to apply just preferences, and restart Codex
to load them.

## Herdr app

`config/herdr-app` holds the Herdr app's `mine` layout, a copy of `main`,
with mods opened by keys: Ctrl+Shift+S sends what you type to the router,
`herdr-router`, which gives it to an open project or starts a new one (see
`ROUTER.md`) and runs pi, or Claude if started by hand with `--claude`;
Ctrl+Shift+R picks a project and Ctrl+Shift+I shows what waits
on you, both in the `project-picker` mod, which reads rows from the server on
127.0.0.1:9000. The `toolbar` mod handles Ctrl+Shift+I and, when it loads,
starts the router, shown as Chief of Staff, if none runs. Its button restarts
the router, which reads `ROUTER.md` only when it starts, and moves its space to
the top.

The app doesn't notice edits made through those links, so after editing a
mod here, switch layouts away and back (Ctrl+Shift+L) to reload it.

## herdr-project-web

One server, written in TypeScript, behind all of the above. `hp`, the picker,
`bin/agent-hook` and `bin/claude-statusline` are small clients of it, over a
Unix socket at `~/.local/state/herdr-project/run/server.sock`. They need it
running: without it `hp` and the picker start it in the background, logging
to `~/.local/state/herdr-project/watch.log`, and hooks do nothing.
Plain `claude` in a shell still works for fixing it.

Its localhost-only page asks every agent a question at `/`: each gets it as
the comments below do, and replies with `herdr-project --reply`, and the page
shows the replies.
At `/projects` it shows the open projects under `~/project`, with their agents,
and how each worktree differs from where its branch left the remote's default
branch.
A branch's diff starts from its pull request's base, for the open ones the
watcher finds (yours, updated in the last two weeks), else the base chosen on
the page, which `gh pr create` also uses, else the branch it was created from
until that is merged, else the default branch.

Clicking a line number in a diff comments on that line, and the comments go to
the agent you choose as one message. It is typed in once the agent is idle, or,
for Claude Code, which takes what is typed into its turn, also while it works;
never while it is blocked on a prompt or its state isn't known.

The server needs Node 22.13 or later and its packages:

```
cd herdr-project-web && npm install
```

It serves http://127.0.0.1:9000/. If the page doesn't come up, look in
`~/.local/state/herdr-project/web.log`. To restart it on new code, touch
`herdr-project-web/restart.stamp`; open pages reload once it runs another
commit.
