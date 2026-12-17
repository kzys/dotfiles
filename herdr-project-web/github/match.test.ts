import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pullRequests } from "./pullrequest.ts";
import { owner, worktrees } from "./match.ts";
import { gitCheckout, prNode, search, tmp } from "./fixtures.ts";
import { notesTexts } from "../checks/owners.ts";

test("finds projects of pull requests", async () => {
  const root = tmp();
  gitCheckout(join(root, "20261001-a/app"), "me/one");
  gitCheckout(join(root, "20261001-a/other"), "me/two", "git@github.com:org/other.git");
  mkdirSync(join(root, "20261002-b"));
  writeFileSync(join(root, "20261002-b/AGENT-prs.md"), "- app#3 and app#40 wait for review\n");
  writeFileSync(join(root, "20261002-b/README.md"), "app#3\n");
  mkdirSync(join(root, "20261003-c"));
  writeFileSync(join(root, "20261003-c/AGENT-main.md"), "https://github.com/org/app/pull/5 done\n");
  const [trees, texts] = [await worktrees(root), notesTexts(root)];
  const prs = Object.fromEntries(pullRequests(search(
    prNode(1, "me/one"), prNode(2, "me/two"), prNode(3, "x"), prNode(4, "y"), prNode(5, "z"),
  )).map((p) => [p.number, p]));
  const found = (n: number) => owner(prs[n], trees, texts);
  assert.deepEqual(found(1), { project: join(root, "20261001-a"), role: null });
  // The checkout on me/two is of another repository.
  assert.equal(found(2), null);
  assert.deepEqual(found(3), { project: join(root, "20261002-b"), role: "prs" });
  assert.equal(found(4), null);
  assert.equal(found(5)?.project, join(root, "20261003-c"));
});

test("needs the pull request's repo in the worktree", () => {
  const [pr] = pullRequests(search(prNode(1, "me/one", { repo: "Org/App" })));
  const tree = (repo: string | null) => [{ project: "/p/a", branch: "me/one", repo }];
  assert.equal(owner(pr, tree("org/app"), [])?.project, "/p/a");
  assert.equal(owner(pr, tree(null), []), null);
});
