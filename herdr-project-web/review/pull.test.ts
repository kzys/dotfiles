import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { parseDiff } from "../diff/diff.ts";
import { github } from "../github/api.ts";
import { gitCheckout, tmp } from "../github/fixtures.ts";
import { draftOf, draftReview } from "./pull.ts";
import type { Comment } from "./review.ts";

const DIFF = `diff --git a/app.ts b/app.ts
index 1111111..2222222 100644
--- a/app.ts
+++ b/app.ts
@@ -10,4 +10,5 @@ function main() {
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 return a;
`;

const at = (side: "old" | "new", line: number, code: string, body = "why?"): Comment => ({ path: "app.ts", side, line, code, body });

test("puts comments on the lines the pull request's diff shows", () => {
  const draft = draftOf([at("old", 11, "const b = 2;"), at("new", 11, "const b = 3;"), at("new", 10, "const a = 1;", " ok ")], parseDiff(DIFF));
  assert.deepEqual(draft, {
    body: "",
    comments: [
      { path: "app.ts", side: "LEFT", line: 11, body: "why?" },
      { path: "app.ts", side: "RIGHT", line: 11, body: "why?" },
      { path: "app.ts", side: "RIGHT", line: 10, body: "ok" },
    ],
  });
});

test("puts a comment on several lines on all of them", () => {
  const draft = draftOf([at("new", 11, "const b = 3;\nconst c = 4;")], parseDiff(DIFF));
  assert.deepEqual(draft.comments, [{ path: "app.ts", side: "RIGHT", line: 12, start_line: 11, start_side: "RIGHT", body: "why?" }]);
});

test("quotes in the body the comments on lines the diff doesn't show as they were", () => {
  // Past the diff, as with more context on the page; changed since; and
  // partly past it.
  const draft = draftOf(
    [at("new", 30, "x();"), at("new", 11, "const b = 5;", "and this"), at("new", 13, "return a;\n}"), at("old", 11, "const b = 2;")],
    parseDiff(DIFF),
  );
  assert.deepEqual(draft.comments, [{ path: "app.ts", side: "LEFT", line: 11, body: "why?" }]);
  assert.equal(
    draft.body,
    "`app.ts:30`\n> x();\n\nwhy?\n\n`app.ts:11`\n> const b = 5;\n\nand this\n\n`app.ts:13-14`\n> return a;\n> }\n\nwhy?",
  );
});

/** Returns a new git checkout of branch topic of o/r, pulling from merge
 * of remote if given. */
const checkout = (remote?: string, merge?: string): string => {
  const dir = join(tmp(), "r");
  gitCheckout(dir, "topic", "git@github.com:o/r.git");
  if (remote) execFileSync("git", ["-C", dir, "config", "branch.topic.remote", remote]);
  if (merge) execFileSync("git", ["-C", dir, "config", "branch.topic.merge", merge]);
  return dir;
};

const PULL = { data: { repository: { ref: { associatedPullRequests: { nodes: [{ url: "https://github.com/o/r/pull/7", baseRefOid: "base", headRefOid: "abc" }] } } } } };

/** Returns a client of GitHub's API that answers the query for a pull
 * request with found, the compare of base and abc with DIFF and a review
 * with reviewed, keeping each request. */
function fakeGitHub(reviewed: [number, object] = [200, { html_url: "https://github.com/o/r/pull/7#pullrequestreview-1" }], found: object = PULL) {
  const requests: { method: string; url: string; accept: string; body: any }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    requests.push({ method: String(init.method), url, accept: headers.accept, body: JSON.parse(String(init.body ?? "null")) });
    if (url.endsWith("/graphql")) return Response.json(found);
    if (url.endsWith("/compare/base...abc")) return new Response(DIFF, { headers: { "content-type": "text/plain" } });
    return new Response(JSON.stringify(reviewed[1]), { status: reviewed[0], headers: { "content-type": "application/json" } });
  };
  return { octokit: github(async () => "t", { request: { fetch } }), requests };
}

test("drafts a review of the branch's pull request", async () => {
  const { octokit, requests } = fakeGitHub();
  const drafted = await draftReview(checkout(), [at("new", 11, "const b = 3;"), at("new", 30, "x();")], octokit);
  assert.deepEqual(drafted, { url: "https://github.com/o/r/pull/7#pullrequestreview-1", inline: 1, quoted: 1 });
  assert.deepEqual(requests[0].body.variables, { owner: "o", name: "r", ref: "refs/heads/topic" });
  requests.shift();
  assert.deepEqual(requests.map((r) => [r.method, r.url]), [
    ["GET", "https://api.github.com/repos/o/r/compare/base...abc"], ["POST", "https://api.github.com/repos/o/r/pulls/7/reviews"],
  ]);
  assert.equal(requests[0].accept, "application/vnd.github.v3.diff");
  // No event, so that it stays a draft.
  assert.deepEqual(requests[1].body, {
    commit_id: "abc",
    body: "`app.ts:30`\n> x();\n\nwhy?",
    comments: [{ path: "app.ts", side: "RIGHT", line: 11, body: "why?" }],
  });
});

test("says why GitHub refused the draft", async () => {
  const { octokit } = fakeGitHub([422, { message: "User can only have one pending review per pull request" }]);
  await assert.rejects(draftReview(checkout(), [at("new", 11, "const b = 3;")], octokit), {
    message: /User can only have one pending review per pull request/,
  });
});


test("says when the branch has no open pull request", async () => {
  const { octokit } = fakeGitHub(undefined, { data: { repository: { ref: { associatedPullRequests: { nodes: [] } } } } });
  await assert.rejects(draftReview(checkout(), [at("new", 11, "const b = 3;")], octokit), { message: "no open pull request for o/r:topic" });
});

test("finds the pull request of the branch the checkout pulls from", async () => {
  const { octokit, requests } = fakeGitHub();
  await draftReview(checkout("https://github.com/alice/r.git", "refs/heads/fix"), [at("new", 11, "const b = 3;")], octokit);
  assert.deepEqual(requests[0].body.variables, { owner: "alice", name: "r", ref: "refs/heads/fix" });
});

test("finds the pull request a checkout of it pulls from", async () => {
  const pull = { url: "https://github.com/o/r/pull/7", baseRefOid: "base", headRefOid: "abc", state: "OPEN" };
  const { octokit, requests } = fakeGitHub(undefined, { data: { repository: { pullRequest: pull } } });
  const drafted = await draftReview(checkout("origin", "refs/pull/7/head"), [at("new", 11, "const b = 3;")], octokit);
  assert.equal(drafted.inline, 1);
  assert.deepEqual(requests[0].body.variables, { owner: "o", name: "r", number: 7 });
  assert.equal(requests[2].url, "https://api.github.com/repos/o/r/pulls/7/reviews");
});
