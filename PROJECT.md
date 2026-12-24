# Project directory

These instructions come from `~/repos/kzys/dotfiles/PROJECT.md`. If
`~/repos/kzys/dotfiles/work/PROJECT.md` exists, read it before anything
else and follow it too.

Each project has a scratch directory under `~/project`; this one's is the
one directly under `~/project` that holds the directory the session
started in. A project is a topic, such as one component or one goal, and
may hold several tasks, each with its own agent, sharing what they learn
there:

```
~/project/
└── <date>-<id>/           this project's directory
    ├── README.md          the project, for all agents
    ├── AGENT-<role>.md    each agent's notes
    ├── <worktree>/        git worktrees for branches
    └── ...                scripts, logs and data

~/repos/
└── <org>/                 a GitHub organization
    ├── LEARNINGS.md       what earlier tasks learned about it
    └── <repo>/            a checkout of its repository
```

Read `README.md` and the `## Remaining` and `## Findings` sections of
each `AGENT-*.md` first, if they exist; read their logs only when you
need the history of earlier work.

Once the task is clear, grep `~/repos/kzys/LEARNINGS.md`, and
`~/repos/<org>/LEARNINGS.md` of the GitHub organization it is about if
there is one, for its systems and topics. Read only the `##` sections that
match.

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
  that `README.md` or the `AGENT-*.md` notes mention counts instead.

Write `README.md` if it doesn't exist; otherwise change it only when the
topic itself changes, not for a new task on it.

## `AGENT-<role>.md`

Each agent keeps its notes in `AGENT-<role>.md`, where `<role>` is a
short name for its part, such as `main` or `reviewer`, in this shape:

```
## Remaining

- [you] <item>

## Findings

- <fact>

## Log

- 2026-10-16 14:50 PDT <entry>
```

- `closed`: added only when the role is closed, as front matter at the
  top of the file (see Closing your role). A link to what carries the
  role's outcome, such as a pull request or a ticket, or a few words on
  it if nothing does.
- `## Remaining`: what's left to do or decide; keep it current, since a
  pane shows it to the user. Each item is a line starting with `- `,
  followed by `[you]` when it waits on the user to decide or do
  something, `[wait]` when it waits on someone else or on CI, or
  `[cleanup]` when it is something to tidy up, such as a worktree, a
  branch, a test cluster or a cordoned node.
  The user's inbox lists the `[you]` items. Remove items once they are
  done, including pull requests that merged or closed.
- `## Findings`: short facts that other agents here would need, such as
  how a system behaves, a constraint or a decision. Fix or drop those
  that turn out wrong.
- `## Log`: what you have done, each entry starting with the date, time
  and zone. It ends the file and only grows, so append entries with
  `>>` instead of editing it, and read the file only up to `## Log`
  when updating the other sections.

Write only to your own file. When resuming another agent's work, keep
using its file, but only if that agent has stopped: if another agent is
live in this directory, it is still working, so pick a role of your own,
as you do for a new task. An agent's directory is `.foreground.cwd` in
`hc get <address>`; the `cwd` in `hc ls` can be out of date. Check the
time with `date` when the session starts, and update your notes about
every hour, and before you finish.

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

After opening a pull request or pushing to one, and whenever you see
its checks finish, tell herdr-project-web so that its board shows it
within seconds rather than at its next check. If it isn't running, this fails silently, and
that's fine:

```
curl -s -X POST --unix-socket "${XDG_STATE_HOME:-$HOME/.local/state}/herdr-project/run/server.sock" http://localhost/pulls/check
```

## Herdr

Your role is `main`, unless you have a new task and another agent is
live or has notes here: then pick your own. Create your notes file as
soon as you have a role, so that others see it is taken. Report a role
other than `main` at the start of every session, including resumed ones.
In the Herdr app, where `$HC_TERMINAL_ID` is set:

```
hc label "$HC_TERMINAL_ID" role=<role>
```

About 5 minutes after the session started, once the task is clear,
write `README.md` if needed. The space takes its name from there.

## Closing your role

When the user says your task is done, close your role: add this front
matter to the top of your notes and empty `## Remaining`, keeping `##
Findings` for the other agents. You may cut your log down to what the
link and your findings don't already say. If you take the role up again,
remove it.

```
---
closed: <link>
---
```

If no other role has anything left, ask the user whether to close the
project too.

## Closing the project

When the user says the project is done, close it, so that its directory
can be deleted:

1. Read every `.md` file in this directory, including other agents'
   notes, and make sure nothing is left behind: each open item is done,
   or carried by what you close the project with.
2. Keep what a later task would need to know, starting from every
   agent's `## Findings`, such as how a system behaves, a fix that
   worked or a step that is easy to get wrong. Append it to
   `~/repos/<org>/LEARNINGS.md` for the GitHub organization it is about,
   or `~/repos/kzys/LEARNINGS.md` if it is about none, under a heading
   for the system or topic, unless it is already there. Leave out this
   project's history.
3. Follow the closing rules below, if any, then empty your
   `## Remaining` section.
4. Offer to delete the directory, after checking that no other agent
   is live in it, and listing what else
   it holds, such as scripts, logs and data. Delete it only if the user
   agrees. Remove its git worktrees first with `git worktree remove`,
   never with `--force`: if one has uncommitted changes or a branch that
   isn't pushed, stop and tell the user.
