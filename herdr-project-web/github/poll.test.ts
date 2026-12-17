import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { poll } from "./poll.ts";
import { view } from "../checks/github-section.ts";
import { gitCheckout, prNode, search, tmp } from "./fixtures.ts";

test("polls pull requests", async () => {
  // Only GitHub is replaced; git, the notes and the state file are real.
  const root = tmp();
  const project = join(root, "project/20261001-a");
  gitCheckout(join(project, "app"), "me/one");
  writeFileSync(join(project, "README.md"), "---\nname: one\n---\n");
  const responses = [search(prNode(1, "me/one", { checks: "PENDING" }), prNode(2, "two")),
                     search(prNode(1, "me/one", { checks: "FAILURE", failed: ["test"] }))];
  const check = () => poll(join(root, "project"), join(root, "state/pull-requests.json"), [], async () => responses.shift());
  let found = await check();
  assert.deepEqual(view(found).items, []);
  assert.deepEqual(view(found).rows.map((r) => [r.label, r.project, r.projectDir, r.checks]),
                   [["app#1", "one", project, "PENDING"], ["app#2", null, null, null]]);
  assert.equal(view(found).lines[0], `… ${"app#1".padEnd(24)} ${"one".padEnd(20)} PR 1`);

  found = await check();
  assert.deepEqual(view(found).items, [{ project, role: null, mark: "pr", text: "app#1 checks failed: test: PR 1" }]);
  assert.ok(view(found).lines[0].startsWith("✗ app#1"));
});

test("keeps open pull requests the search no longer finds, until they close", async () => {
  const root = tmp();
  mkdirSync(join(root, "project"));
  const responses = [search(prNode(1, "a"), prNode(2, "b")), search(prNode(2, "b")), search(prNode(1, "a", { state: "MERGED" }))];
  const urls = async () =>
    (await poll(join(root, "project"), join(root, "state/pull-requests.json"), [], async () => responses.shift())).urls;
  const [one, two] = [1, 2].map((n) => `https://github.com/org/app/pull/${n}`);
  assert.deepEqual(await urls(), [one, two]);
  assert.deepEqual(await urls(), [one, two]);
  assert.deepEqual(await urls(), [two]);
});
