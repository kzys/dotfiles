import assert from "node:assert/strict";
import { test } from "node:test";
import { agentCounts, projectSections, readiness } from "./pulls.ts";
import type { Entry, PullRequest } from "../state.ts";

test("counts agents by state", () => {
  const panes = ["idle", "working", "done", "blocked", "working", null].map((status) => ({ status }));
  assert.deepEqual(agentCounts(panes), [["blocked", 1], ["working", 2], ["idle", 2], ["unknown", 1]]);
  assert.deepEqual(agentCounts([]), []);
});

test("keeps what the watcher found for one project", () => {
  // Projects can share a name, so only the directory tells them apart.
  const pr = (number: number, projectDir: string | null): PullRequest => ({
    url: `u${number}`, repo: "o/r", number, label: `r#${number}`, title: "t", draft: false,
    checks: null, failed: [], runs: [], review: null, project: "same", projectDir,
  });
  const entry = (label: string, projectDir: string | null): Entry =>
    ({ label, title: "t", url: null, waiting: false, project: "same", projectDir });
  const section = { at: null, lines: ["l"] };
  const found = projectSections([
    { ...section, title: "Pull requests", pullRequests: [pr(1, "/p/a"), pr(2, "/p/b"), pr(3, null)] },
    { ...section, title: "Slack", entries: [entry("c1", "/p/b"), entry("c2", "/p/a")] },
    { ...section, title: "Linear", entries: [entry("c3", "/p/b")] },
    { ...section, title: "Other" },
  ], "/p/a");
  assert.deepEqual(found.map((s) => s.title), ["Pull requests", "Slack"]);
  assert.deepEqual(found[0].pullRequests?.map((p) => p.number), [1]);
  assert.deepEqual(found[1].entries?.map((e) => e.label), ["c2"]);
});

test("says where a pull request stands", () => {
  const pr: PullRequest = {
    url: "u", repo: "o/r", number: 1, label: "r#1", title: "t", draft: false,
    checks: "SUCCESS", failed: [], review: null, project: null, projectDir: null,
    runs: [{ name: "a", state: "passed", url: null }, { name: "b", state: "skipped", url: null }],
  };
  const running = [...pr.runs!, { name: "c", state: "running" as const, url: null }];
  const failed = [...running, { name: "d", state: "failed" as const, url: null }];
  assert.deepEqual(readiness(pr), ["ready for review", "ok"]);
  assert.deepEqual(readiness({ ...pr, review: "APPROVED" }), ["ready to merge", "done"]);
  assert.deepEqual(readiness({ ...pr, runs: running }), ["checks running", "wait"]);
  assert.deepEqual(readiness({ ...pr, runs: failed }), ["checks failing", "bad"]);
  assert.deepEqual(readiness({ ...pr, runs: failed, review: "CHANGES_REQUESTED" }),
                   ["changes requested", "bad"]);
  assert.deepEqual(readiness({ ...pr, runs: failed, draft: true }), ["draft", "wait"]);
  // A cancelled check fails GitHub's rollup but isn't failing here.
  const cancelled = [...pr.runs!, { name: "c", state: "cancelled" as const, url: null }];
  assert.deepEqual(readiness({ ...pr, runs: cancelled, checks: "FAILURE" }), ["ready for review", "ok"]);
});
