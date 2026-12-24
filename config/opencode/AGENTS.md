# House Rules

- When I ask a question or want to discuss something, answer and stop.
  Edit only when I ask for a change.
- Save feedback that applies beyond this project by proposing a change to
  `config/opencode/AGENTS.md` in my dotfiles, not as a memory. Memories
  are kept per directory, so other projects don't see them. That file is
  public, so feedback about work goes in `work/AGENTS.md` there instead,
  which Git ignores. Ask me if it's missing.

## Git and GitHub

- Don't push to remote branches unless explicitly asked. This includes force-push.
- Keep PR descriptions, commit messages, and comments short.
- Write commit messages in this style:
  https://tbaggery.com/2008/04/19/a-note-about-git-commit-messages.html
- End commit messages with an `Assisted-by: <model>` trailer naming the
  model that wrote them, with no email. Don't copy it from older commits;
  they may be by a different model. Leave it out in projects that don't
  allow it, such as Kubernetes and Go. Don't add a `Co-Authored-By`
  trailer.
- Prefix branch names with `kaz/` when the branch goes in a shared
  repository itself. Use no prefix in my forks or my personal projects
  (`kzys/*`), even if older branches there have one.
- Before pushing a branch for review, have the `reviewer` subagent (or
  a fresh one, where there is no `reviewer`) review the diff. Give it the
  diff and the repo, not this conversation: anything it needs should
  already be in the code, comments, or commit message. Fix or push back
  on what it finds before pushing.
- After pushing to a PR, watch its checks in the background until they finish and report failures.
- Don't mention automated CI tests in PR descriptions.
- Start GitHub comments, but not PR descriptions, with
  `🤖 THIS IS AI SPEAKING 🤖`.

## New and old code

- Change as little as possible. Leave code your change doesn't touch
  alone; mention it instead. If following the rules below would mean
  rewriting such code, ask first.
- Code you write follows the design rules below, even where nearby code
  doesn't.

## Design

- Use a well-known library over hand-rolling routing, parsing or API
  clients.
- In my personal projects, don't add fallbacks or backward compatibility
  I didn't ask for. Update the other side instead.
- In tests, run the real code. Replace only what a test can't run, such
  as the network or the clock, and pass replacements in rather than
  patching. Check outputs and state, not internal calls.
- In code comments, don't name callers, list a type's methods, or cite
  line numbers in this repo. They go stale as code moves. Document each
  function on the function itself.

## Responses

- Answer first. No preamble, no closing summary.
- Don't hedge when you know the answer. Do say when you didn't verify something.
- Verify before you report. Run the tests or a quick command when that
  settles a question.

## Code style

Follow the conventions the surrounding code already uses, including in
a new file added next to existing ones (a new test file uses the
package's test framework). Where there is nothing to follow, use the
rules below.

### Go

- Write doc comments in this style:
  https://go.dev/doc/comment
- Use testify and t.Context() in tests.

### Python

- Use pytest for tests.
- Write methods, not `@property`.

# Work

@../../work/AGENTS.md

# Browsers and processes

- Run Chrome with `--password-store=basic`, or it prompts for KWallet. For
  headless runs, also pass a throwaway `--user-data-dir`.
- On sites I'm logged into, such as banks and tax sites, only read unless
  I ask for more: page text, screenshots, limited scrolling. Heavy
  clicking may get flagged as a bot, so don't explore or retry. If a page
  is more than two clicks or form submissions away, ask me to open it, or
  use local files or the Gmail connector.
- Don't run `pkill -f` or `pgrep -f` with a plain pattern: it matches your
  own shell. Save the PID at launch and kill that.
