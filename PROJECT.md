# Project directory

This is the whole of `~/repos/kzys/dotfiles/PROJECT.md`, already loaded
for you, so don't open it. If `AGENTS.md` or `PROJECT.md` exists in
`~/repos/kzys/dotfiles/work`, read it before anything else and follow it
too.

Each project has a scratch directory under `~/project`; this one's is the
one directly under `~/project` that holds the directory the session
started in. A project is a topic, such as one component or one goal, and
may hold several tasks, each with its own agent, sharing what they learn
there:

```
~/project/
├── _memory/               the memory every agent shares
└── <date>-<id>/           this project's directory
    ├── README.md          the project, for all agents
    ├── AGENT-<role>.md    deprecated: notes from an earlier setup
    ├── <worktree>/        git worktrees for branches
    └── ...                scripts, logs and data

~/repos/
└── <org>/                 a GitHub organization
    ├── LEARNINGS.md       what earlier tasks learned about it
    └── <repo>/            a checkout of its repository
```

Read `README.md` first, if it exists. Ignore any `AGENT-*.md`, which are
notes from an earlier setup: don't read, update or create them, unless
the user asks about them or you are closing the project.
`~/repos/kzys/dotfiles/2027.md` says what replaced them and how to move a
machine that still uses them; read it only when asked to do that.

Once the task is clear, grep `~/repos/kzys/LEARNINGS.md`, and
`~/repos/<org>/LEARNINGS.md` of the GitHub organization it is about if
there is one, for its systems and topics. Read only the `##` sections that
match.

## Memory

Every agent shares one memory in `~/project/_memory`, with `MEMORY.md`
as its index. The installer sets it as Claude Code's user-level auto
memory directory. Other agents read `MEMORY.md` when they start and open
the files that matter to the task. Save one fact per file, with
front matter giving `name`, a one-line `description` and `metadata.type`
(`user`, `feedback`, `project` or `reference`), and a line for it in
`MEMORY.md`. Update an existing memory when it covers the same fact.

## README.md

`README.md` describes the project for all agents, after this YAML front
matter, so quote a value with `: ` or ` #` in it:

```
---
title: <title>
name: <name>
---
```

- `title`: the topic, not your task, in at most 60 characters.
- `name`: a short name for the topic, in at most 20 characters.
- `repositories`: added only when the project works in checkouts under
  `~/repos` directly rather than in worktrees here, as
  a YAML list of `~/repos/<org>/<repo>`. Worktrees here are found on
  their own and need no entry. Without it, any `~/repos/<org>/<repo>`
  that `README.md` mentions counts instead.

Write `README.md` if it doesn't exist; otherwise change it only when the
topic itself changes or the user makes a decision that later agents need,
not for a new task on it. Don't keep a log or a to-do list in it.

## Checkouts

Git checkouts are under `~/repos/<org>/<repo>`, named after the GitHub
organization and repository. Use them instead of cloning.

Make a git worktree in this project's directory to work on a branch;
don't switch branches in an existing checkout. `~/repos/kzys/dotfiles`
is the exception: tools read their config from that checkout, so start a
branch there with `git switch -c` from where it is, and don't switch to
other branches.

For a branch stacked on another, name the parent when creating it, as in
`git worktree add -b <branch> <path> <parent>`, so that its diff starts there.

Before working in a checkout or worktree, read the `AGENTS.md` and
`CLAUDE.md`, if any, at its root and in each directory from there down to
the files you change. They may not be loaded on their own when a session
starts outside the repository.

After opening a pull request or pushing to one, and whenever you see
its checks finish, tell herdr-project-web so that its board shows it
within seconds rather than at its next check. If it isn't running, this fails silently, and
that's fine:

```
curl -s -X POST --unix-socket "${XDG_STATE_HOME:-$HOME/.local/state}/herdr-project/run/server.sock" http://localhost/pulls/check
```

## Herdr

Your role is `main`, unless you have a new task and another agent is
live here: then pick your own. Report a role other than `main` at the
start of every session, including resumed ones. An agent's directory is
`.foreground.cwd` in `hc get <address>`; the `cwd` in `hc ls` can be out
of date.
In the Herdr app, where `$HC_TERMINAL_ID` is set:

```
hc label "$HC_TERMINAL_ID" role=<role>
```

About 5 minutes after the session started, once the task is clear,
write `README.md` if needed. The space takes its name from there.

## Closing the project

When the user says the project is done, close it, so that its directory
can be deleted:

1. Read every `.md` file in this directory, including any `AGENT-*.md`,
   and make sure nothing is left behind: each open item is done, or
   carried by what you close the project with.
2. Save what a later task would need to know to memory, unless it is
   already there. Leave out this project's history.
3. Follow the closing rules below, if any.
4. Offer to delete the directory, after checking that no other agent
   is live in it, and listing what else
   it holds, such as scripts, logs and data. Delete it only if the user
   agrees. Check all worktrees first. If one has uncommitted changes or a
   branch that isn't pushed, stop and tell the user. Once those checks pass,
   archive every unarchived Codex user session for the project directory and
   its worktrees with `codex archive <session-id>`. This keeps the transcripts
   and clears the project from the active list in mobile Codex. Remove the
   worktrees with `git worktree remove` before deleting the project directory.
   Never use `--force`.
