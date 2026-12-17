import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { AppPane } from "./herdr/pane.ts";
import { linkParts } from "./project/inbox.ts";
import { readProjects } from "./project/project.ts";
import { type Watched, pullRequestLinks, stateOf } from "./state.ts";

/** Returns the state stateOf gives for the projects under projectRoot. */
const readState = (watched: Watched | null, projectRoot: string, panes: AppPane[] | null = null, home = homedir(),
                   checkouts: Record<string, string[]> = {}) =>
  stateOf(watched, readProjects(projectRoot, home, checkouts), panes);

test("reads what the watcher found and the projects' notes", () => {
  const root = mkdtempSync(join(tmpdir(), "herdr-project-web-"));
  const projects = join(root, "project");
  const p1 = join(projects, "20261018-a");
  const p2 = join(projects, "20261017-b");
  const p3 = join(projects, "20261019-z");
  const closed = join(projects, "20261016-c");
  const hidden = join(projects, ".trash");
  for (const d of [p1, p2, p3, closed, hidden]) mkdirSync(d, { recursive: true });
  writeFileSync(join(closed, "README.md"), "---\nclosed: done\n---\n");
  writeFileSync(join(hidden, "AGENT-main.md"), "## Remaining\n- [you] Old\n");
  writeFileSync(join(p1, "README.md"), "---\ntitle: Do A\nname: a\n---\n");
  writeFileSync(join(p1, "AGENT-main.md"), "## Remaining\n- [you] Pick one\n");
  writeFileSync(join(p2, "AGENT-main.md"), "## Remaining\n- [wait] CI\n");
  mkdirSync(join(p1, "repo"));
  writeFileSync(join(p1, "repo", ".git"), "gitdir: elsewhere\n");
  mkdirSync(join(p1, "logs"));
  const watched: Watched = {
    sections: [{ title: "Slack", at: null, lines: ["Cannot check Slack"] }],
    inbox: {
      Linear: [{ project: p1, role: "main", mark: "linear", text: "ABC-1" }],
      Slack: [{ project: join(projects, "gone"), role: null, mark: "slack", text: "hi" },
              { project: null, role: null, mark: "slack", text: "dm" }],
      "Pull requests": [{ project: closed, role: null, mark: "pr", text: "c#1 failed" }],
    },
    urls: ["https://github.com/o/r/pull/1"],
    at: "2026-10-26T12:00:00.000Z",
  };

  const s = readState(watched, projects);
  assert.deepEqual(s.links, { "o/r#1": "https://github.com/o/r/pull/1", "r#1": "https://github.com/o/r/pull/1" });
  assert.deepEqual(s.sections, watched.sections);
  assert.equal(s.watchedAt, "2026-10-26T12:00:00.000Z");
  // The worktree's repository is gone, so git can't name its last commit.
  assert.deepEqual(s.projects.map((p) => [p.name, p.title, p.worktrees, p.items.map((i) => i.text)]), [
    ["a", "Do A", [{ dir: join(p1, "repo"), subject: null }], ["Pick one", "ABC-1"]],
    ["20261019-z", "(no title)", [], []],
    ["20261017-b", "(no title)", [], []],
  ]);
  const panes: AppPane[] = [
    { pane_id: "t1", workspace_id: "sp1", cwd: p2 },
    { pane_id: "t2", workspace_id: "sp2", cwd: p3, agent: "claude", agent_status: "idle", role: "main" },
    { pane_id: "t3", workspace_id: "sp2", cwd: join(p3, "wt"), agent: "claude", agent_status: "working" },
  ];
  assert.deepEqual(readState(watched, projects, panes).projects.map((p) => [p.name, p.panes]), [
    ["a", []],
    ["20261019-z", [{ id: "t2", cwd: p3, role: "main", status: "idle" },
                    { id: "t3", cwd: join(p3, "wt"), role: null, status: "working" }]],
    ["20261017-b", []],
  ]);
  // A closed project has no items, so the watcher's stay unowned.
  assert.deepEqual(s.unowned.map((i) => i.text), ["hi", "dm", "c#1 failed"]);

  assert.deepEqual(readState(null, join(root, "none")), {
    sections: null, watchedAt: null, projects: [], unowned: [], links: {}, agents: null,
  });
});

test("lists the checkouts a project works in after its worktrees", () => {
  const root = mkdtempSync(join(tmpdir(), "herdr-project-web-"));
  const projects = join(root, "project");
  const [p1, p2] = [join(projects, "20261018-a"), join(projects, "20261017-b")];
  for (const d of [join(p1, "wt"), p2, join(root, "repos/o/r1"), join(root, "repos/o/r2")])
    mkdirSync(d, { recursive: true });
  for (const d of [join(p1, "wt"), join(root, "repos/o/r1"), join(root, "repos/o/r2")])
    writeFileSync(join(d, ".git"), "gitdir: elsewhere\n");
  // The field wins over what the notes name.
  writeFileSync(join(p1, "README.md"), "---\nrepositories: [~/repos/o/r2, ~/repos/o/gone]\n---\nIn ~/repos/o/r1.\n");
  writeFileSync(join(p1, "AGENT-main.md"), "## Remaining\n- [you] Pick one\n");
  writeFileSync(join(p2, "AGENT-main.md"), "## Remaining\n- [you] Check ~/repos/o/r1\n");

  const s = readState(null, projects, null, root);
  assert.deepEqual(s.projects.map((p) => p.worktrees.map((w) => w.dir)), [
    [join(p1, "wt"), join(root, "repos/o/r2")],
    [join(root, "repos/o/r1")],
  ]);
  // Those agents went into count too, each once, if still there.
  const links = { [p2]: [join(root, "repos/o/r1"), join(root, "repos/o/r2"), join(root, "repos/o/gone")] };
  const linked = readState(null, projects, null, root, links);
  assert.deepEqual(linked.projects[1].worktrees.map((w) => w.dir), [join(root, "repos/o/r1"), join(root, "repos/o/r2")]);
});

test("links pull requests by their labels", () => {
  const links = pullRequestLinks([
    "https://github.com/kzys/dotfiles/pull/80",
    "https://github.com/kzys/containerd/pull/12",
    "https://github.com/containerd/containerd/pull/12",
    "https://example.com/x",
  ]);
  assert.deepEqual(links, {
    "kzys/dotfiles#80": "https://github.com/kzys/dotfiles/pull/80",
    "dotfiles#80": "https://github.com/kzys/dotfiles/pull/80",
    "kzys/containerd#12": "https://github.com/kzys/containerd/pull/12",
    "containerd/containerd#12": "https://github.com/containerd/containerd/pull/12",
  });
  assert.deepEqual(pullRequestLinks([]), {});

  assert.deepEqual(linkParts("✓ ● dotfiles#80     dotfiles   Add it", links), [
    ["✓ ● "], ["dotfiles#80", "https://github.com/kzys/dotfiles/pull/80"],
    ["     dotfiles   Add it"]]);
  // A label two pull requests share links only with its owner.
  assert.deepEqual(linkParts("containerd#12 and containerd/containerd#12", links), [
    ["containerd#12"], [" and "],
    ["containerd/containerd#12", "https://github.com/containerd/containerd/pull/12"]]);
  // Another owner's pull request with the same name isn't this one.
  assert.deepEqual(linkParts("other/dotfiles#80 is done", links), [
    ["other/dotfiles#80"], [" is done"]]);
  assert.deepEqual(linkParts("see https://x.test/pull/1#c-2) or x#1", links), [
    ["see "], ["https://x.test/pull/1#c-2", "https://x.test/pull/1#c-2"], [") or "], ["x#1"]]);
  assert.deepEqual(linkParts("__proto__#1 constructor", links), [["__proto__#1"], [" constructor"]]);
});
