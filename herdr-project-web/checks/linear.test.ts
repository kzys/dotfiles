import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Issue, owner, poll } from "./linear.ts";
import type { NotesText, Owner } from "./owners.ts";

function issue(identifier: string, updated_at: string,
               { waiting = false, links = [] as string[], state = "Backlog" } = {}): Issue {
  return { identifier, title: `Title ${identifier}`, state, url: `https://linear.app/x/issue/${identifier}`,
           updated_at, summary: `about ${identifier}`, waiting_on_me: waiting, links };
}

test("finds the projects of Linear issues", () => {
  const texts: NotesText[] = [["/p/a", "main", "tracks ABC-123 and ABC-12"], ["/p/b", null, "XABC-7 XYZ-45"]];
  const prOwners: Record<string, Owner> = { "https://github.com/o/r/pull/1": { project: "/p/x" } };
  const find = (i: Issue) => owner(i, texts, prOwners)?.project ?? null;
  assert.equal(find(issue("ABC-123", "")), "/p/a");
  assert.equal(find(issue("ABC-1", "")), null);
  assert.equal(find(issue("ABC-7", "")), null);
  assert.equal(find(issue("XYZ-45", "")), "/p/b");
  assert.equal(find(issue("ABC-9", "", { links: ["https://github.com/o/r/pull/1"] })), "/p/x");
});

test("polls Linear", async () => {
  const dir = mkdtempSync(join(tmpdir(), "linear-"));
  mkdirSync(join(dir, "a"));
  const texts: NotesText[] = [[join(dir, "a"), "main", "ABC-2"]];
  const found = [issue("ABC-1", "2026-10-15T00:00Z", { waiting: true }),
                 issue("ABC-2", "2026-10-16T00:00Z", { waiting: true, state: "In Progress" }),
                 issue("ABC-3", "2026-10-13T00:00Z")];
  const { rows, items } = await poll(texts, join(dir, "state"), {}, async () => found);
  assert.deepEqual(rows[0], { label: "ABC-2", title: "Title ABC-2", note: "about ABC-2", detail: "In Progress",
                              url: "https://linear.app/x/issue/ABC-2", waiting: true, project: "a",
                              projectDir: join(dir, "a") });
  assert.deepEqual((rows as { label: string }[]).map((r) => r.label), ["ABC-2", "ABC-1", "ABC-3"]);
  assert.deepEqual(items.map((i) => [i.project, i.text]), [[null, "ABC-1: about ABC-1"], [join(dir, "a"), "ABC-2: about ABC-2"]]);
});
