import assert from "node:assert/strict";
import { test } from "node:test";
import { pullRequests } from "./pullrequest.ts";
import { fetch, github, requestCopilot, searchQuery } from "./api.ts";
import { prNode } from "./fixtures.ts";

test("searches pull requests in orgs", () => {
  const since = new Date(2026, 9, 2, 12);
  assert.equal(searchQuery(since), "is:pr author:@me archived:false updated:>=2026-10-02 sort:updated-desc");
  assert.equal(searchQuery(since, ["a", "b"]),
               "is:pr author:@me archived:false org:a org:b updated:>=2026-10-02 sort:updated-desc");
  assert.equal(searchQuery(since, ["a"], true),
               "is:pr author:@me archived:false is:open org:a updated:>=2026-10-02 sort:updated-desc");
});

/** Returns a client of GitHub's API whose requests answer reply gives,
 * as [status, body], keeping each request's URL, headers and body. */
function fakeGitHub(reply: (body: any) => [number, object | string], token = async () => "t", now = Date.now) {
  const requests: { url: string; headers: Record<string, string>; body: any }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body ?? "null"));
    requests.push({ url, headers: init.headers as Record<string, string>, body });
    const [status, out] = reply(body);
    if (typeof out === "string") return new Response(out, { status, headers: { "content-type": "text/html" } });
    return new Response(JSON.stringify(out), { status, headers: { "content-type": "application/json" } });
  };
  return { octokit: github(token, { request: { fetch } }, now), requests };
}

test("searches with gh's token, asking for it again once GitHub refuses it", async () => {
  const tokens = ["old", "new"];
  let status = 401;
  const { octokit, requests } = fakeGitHub(() => [status, status === 401 ? { message: "Bad credentials" } : { data: { search: { nodes: [] } } }], async () => tokens.shift()!);
  await assert.rejects(fetch(octokit), { message: /Bad credentials/ });
  status = 200;
  assert.deepEqual(await fetch(octokit, ["a"]), { data: { open: { nodes: [] }, search: { nodes: [] } } });
  assert.deepEqual(requests.map((r) => [r.url, r.headers.authorization]), [
    ["https://api.github.com/graphql", "token old"], ["https://api.github.com/graphql", "token old"],
    ["https://api.github.com/graphql", "token new"], ["https://api.github.com/graphql", "token new"],
  ]);
  assert.deepEqual(requests.slice(2).map((r) => r.body.variables.q.match(/^is:pr author:@me archived:false (is:open )?org:a /)?.[1] ?? "").sort(),
                   ["", "is:open "]);
});

test("reads gh's token again once it has had it for a while", async () => {
  let clock = 0;
  let reads = 0;
  const { octokit, requests } = fakeGitHub(() => [200, { data: { search: { nodes: [] } } }], async () => `t${++reads}`, () => clock);
  await fetch(octokit);
  clock = 60_000;
  await fetch(octokit);
  clock = 6 * 60_000;
  await fetch(octokit);
  assert.deepEqual(requests.map((r) => r.headers.authorization), ["t1", "t1", "t1", "t1", "t2", "t2"].map((t) => `token ${t}`));
});

test("shows why GitHub failed", async () => {
  const { octokit } = fakeGitHub(() => [502, { message: "Bad Gateway" }]);
  await assert.rejects(fetch(octokit), { message: /Bad Gateway/ });
  // As from a proxy, which Octokit would pass on as no data.
  const html = fakeGitHub(() => [200, "<html>sign in</html>"]);
  await assert.rejects(fetch(html.octokit), { message: "GitHub's answer couldn't be read" });
});

test("says GitHub took too long", async () => {
  const fetchSlowly = (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
  });
  // AbortSignal.timeout doesn't keep the test running until it fires.
  const awake = setTimeout(() => {}, 1000);
  await assert.rejects(fetch(github(async () => "t", { request: { fetch: fetchSlowly } }), [], 14, 10), { message: "GitHub took too long" });
  clearTimeout(awake);
});

test("asks Copilot to review", async () => {
  const { octokit, requests } = fakeGitHub((body) =>
    [200, body.query.startsWith("query") ? { data: { repository: { pullRequest: { id: "PR_1" } } } } : { data: {} }]);
  await requestCopilot("https://github.com/org/app/pull/1", octokit);
  assert.deepEqual(requests[0].body.variables, { owner: "org", name: "app", number: 1 });
  assert.equal(requests[1].body.variables.id, "PR_1");
  assert.match(requests[1].body.query, /requestReviewsByLogin\(input: \{ pullRequestId: \$id, botLogins: \["copilot-pull-request-reviewer\[bot\]"\], union: true \}\)/);
  const refused = fakeGitHub(() => [200, { data: null, errors: [{ type: "UNPROCESSABLE", message: "no Copilot here" }] }]);
  await assert.rejects(requestCopilot("https://github.com/org/app/pull/1", refused.octokit), { message: /no Copilot here/ });
  // The client only asks github.com.
  await assert.rejects(requestCopilot("https://ghe.example.com/org/app/pull/1", octokit), { message: /not a pull request on github.com/ });
});

test("keeps what it could read when the rest is forbidden", async () => {
  const answer = (errors: object[]) => fakeGitHub((body) =>
    [200, { data: { search: { nodes: body.variables.q.includes("is:open") ? [null] : [null, prNode(1, "a")] } }, errors }]).octokit;
  const prs = pullRequests(await fetch(answer([{ type: "FORBIDDEN", message: "SAML" }, { type: "FORBIDDEN", message: "SAML" }])));
  assert.deepEqual(prs.map((p) => p.number), [1]);
  await assert.rejects(fetch(answer([{ type: "FORBIDDEN", message: "SAML" }, { type: "INTERNAL", message: "broke" }])), { message: /broke/ });
});

test("reads each search a page at a time, up to 50 pull requests", async () => {
  const page = (after: string | null, first: number, more: boolean) =>
    ({ search: { pageInfo: { hasNextPage: more, endCursor: more ? `${after ?? ""}+` : null }, nodes: Array(first).fill(null) } });
  const { octokit, requests } = fakeGitHub(({ variables: { q, first, after } }) =>
    [200, { data: page(after, first, !q.includes("is:open") || after === null) }]);
  const found = await fetch(octokit);
  assert.deepEqual([found.data.open.nodes.length, found.data.search.nodes.length], [40, 50]);
  const asked = (open: boolean) =>
    requests.filter((r) => r.body.variables.q.includes("is:open") === open).map((r) => [r.body.variables.first, r.body.variables.after]);
  assert.deepEqual(asked(true), [[20, null], [20, "+"]]);
  assert.deepEqual(asked(false), [[20, null], [20, "+"], [10, "++"]]);
});

test("keeps the pages it read when a later one fails, and each error once", async () => {
  const saml = { type: "FORBIDDEN", message: "SAML" };
  const { octokit } = fakeGitHub(({ variables: { q, after } }) => {
    if (q.includes("is:open")) return [200, { data: { search: { pageInfo: { hasNextPage: !after, endCursor: "c" }, nodes: [prNode(1, "a")] } }, errors: [saml] }];
    if (!after) return [200, { data: { search: { pageInfo: { hasNextPage: true, endCursor: "c" }, nodes: [prNode(2, "a")] } } }];
    return [504, { message: "Gateway Timeout" }];
  });
  const found = await fetch(octokit);
  assert.deepEqual([found.data.open.nodes.length, found.data.search.nodes.length], [2, 1]);
  assert.deepEqual(found.errors.map((e: any) => e.message), ["SAML", "Gateway Timeout"]);
});

test("stops the other search once one fails", async () => {
  const asked: string[] = [];
  const fetchSome = async (_url: string, init: RequestInit) => {
    const { variables: { q } } = JSON.parse(String(init.body));
    asked.push(q.includes("is:open") ? "open" : "all");
    if (q.includes("is:open")) return Response.json({ message: "Bad Gateway" }, { status: 502 });
    await new Promise((resolve) => setTimeout(resolve, 10));
    init.signal!.throwIfAborted();
    return Response.json({ data: { search: { pageInfo: { hasNextPage: true, endCursor: "c" }, nodes: [null] } } });
  };
  await assert.rejects(fetch(github(async () => "t", { request: { fetch: fetchSome } })), { message: /Bad Gateway/ });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(asked, ["open", "all"]);
});
