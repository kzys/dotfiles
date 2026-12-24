# Safety first

- Don't push to remote branches unless explicitly asked. This includes force-push.
- After pushing to a PR, watch its checks in the background until they finish and report failures.
- Before pushing a branch for review, have the `reviewer` subagent (or
  a fresh one, where there is no `reviewer`) review the diff. Give it the
  diff and the repo, not this conversation: anything it needs should
  already be in the code, comments, or commit message. Fix or push back
  on what it finds before pushing.

# House Rules

- Keep PR descriptions, commit messages, and comments short.
- Write commit messages in this style:
  https://tbaggery.com/2008/04/19/a-note-about-git-commit-messages.html
- Prefix branch names with `kaz/` when the branch goes in a shared
  repository itself. Use no prefix in my forks or my personal projects
  (`kzys/*`), even if older branches there have one.
- In code comments, don't name callers, list a type's methods, or cite
  line numbers in this repo. They go stale as code moves. Document each
  function on the function itself.
- Don't mention automated CI tests in PR descriptions.
- Run Chrome with `--password-store=basic`, or it prompts for KWallet. For
  headless runs, also pass a throwaway `--user-data-dir`.
- Keep browser automation on sites I'm logged into, such as banks and
  tax sites, minimal; heavy clicking may get flagged as a bot. To check a
  page, read its text or take a screenshot. Scrolling through it is fine,
  but stop if it keeps loading more. Don't click through menus, explore,
  or retry failing actions. If getting to the page takes more than one or
  two clicks or form submissions, ask me to open or download it, or use
  local files or the Gmail connector instead.

## New and old code

- Change as little as possible. Don't touch unrelated code.
- Code you write follows the design rules below, even where nearby code
  doesn't.
- Don't extend a pattern they rule out: if your change would add a fifth
  boolean to four that should be one enum, make it the enum.
- Leave code your change doesn't touch alone; mention it instead. If
  following the rules would mean rewriting such code, ask first.

## Design

- Make invalid states impossible to express. Pick types whose every
  value is meaningful: one enum, not booleans that exclude each other;
  data tied to a state inside that state; values checked once at the
  boundary, then carried in a type that can only hold valid ones.
- Keep logic in functions that take and return plain values, and keep
  I/O at the edges.
- In tests, run the real code. Replace only what a test can't run, such
  as the network or the clock, and pass replacements in rather than
  patching. Check outputs and state, not internal calls.

## Responses

- Answer first. No preamble, no closing summary.
- Don't hedge when you know the answer. Do say when you didn't verify something.
- Verify before you report. Run the tests or a quick command when that
  settles a question.

## Code style

Follow the conventions the surrounding code already uses, including in
a new file added next to existing ones (a new test file uses the
package's test framework). Where there is nothing to follow, use the
rules below. Only the rules about tools and style give way to the
surrounding code; the rest are design rules and follow "New and old
code".

### Go

- Write doc comments in this style:
  https://go.dev/doc/comment
- Use testify and t.Context() in tests.
- Don't panic if you can return an error. Unreachable cases can become
  reachable.

### Python

- Use pytest for tests.
- Write methods, not `@property`.

## Attribution

- GitHub comments (not PR descriptions)
  - Start them with `🤖 THIS IS AI SPEAKING 🤖`.
- Git commits
  - End them with an `Assisted-by: <model>` trailer naming the model that
    wrote them, with no email. Don't copy it from older commits; they may be
    by a different model. Leave it out in projects that don't allow it, such
    as Kubernetes and Go.
  - Don't add a `Co-Authored-By` trailer.

# Work

@../../work/AGENTS.md
