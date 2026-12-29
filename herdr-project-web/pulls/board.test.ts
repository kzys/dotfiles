import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MINE_MAX, askCopilot, byLane, canAskCopilot, cards, isOpen, orgHue, recent, sortByOrg, stage, stillAsked, tooMany,
  withOrgColors,
} from "./board.ts";
import type { PullRequest as Pull } from "../github/pullrequest.ts";

function pull(number: number, over: Partial<Pull> = {}): Pull {
  return {
    url: `https://github.com/org/app/pull/${number}`, repo: "org/app", head: "org/app", number, title: `PR ${number}`,
    branch: `b${number}`, state: "OPEN", draft: false, checks: null, runs: [], review: null,
    mergedAt: null, copilot: "none", copilotReviews: 0, ...over,
  };
}

test("puts a pull request at the stage of what it waits for", () => {
  assert.equal(stage(pull(1)), "approval");
  assert.equal(stage(pull(1, { checks: "SUCCESS" })), "approval");
  assert.equal(stage(pull(1, { checks: "SUCCESS", copilot: "passed" })), "approval");
  assert.equal(stage(pull(1, { checks: "PENDING" })), "computers");
  assert.equal(stage(pull(1, { checks: "FAILURE", copilot: "passed" })), "computers");
  assert.equal(stage(pull(1, { checks: "SUCCESS", copilot: "requested" })), "computers");
  assert.equal(stage(pull(1, { checks: "SUCCESS", copilot: "unresolved" })), "computers");
  assert.equal(stage(pull(1, { checks: "SUCCESS", review: "APPROVED" })), "approved");
  assert.equal(stage(pull(1, { checks: "PENDING", review: "APPROVED" })), "computers");
  // A draft waits for the user, whatever else has come of it.
  assert.equal(stage(pull(1, { draft: true, checks: "FAILURE", copilot: "unresolved" })), "draft");
  assert.equal(stage(pull(1, { draft: true, review: "APPROVED" })), "draft");
  assert.equal(stage(pull(1, { review: "APPROVED", state: "MERGED" })), "merged");
});

test("shows open pull requests and those merged within a day", () => {
  const now = new Date("2026-11-16T12:00:00Z");
  const prs = [
    pull(1, { copilot: "passed" }),
    pull(2, { state: "MERGED", mergedAt: "2026-11-15T13:00:00Z" }),
    pull(3, { state: "MERGED", mergedAt: "2026-11-15T11:00:00Z" }),
    pull(4, { state: "CLOSED" }),
  ];
  const owners = { [prs[0].url]: { project: "/p/20261101-a", dir: null, role: null } };
  const shown = cards(prs, owners, (d) => `name of ${d}`).filter((c) => recent(c, now.getTime()));
  assert.deepEqual(shown.map((c) => [c.label, c.stage, c.project, c.projectDir]), [
    ["app#1", "approval", "name of /p/20261101-a", "/p/20261101-a"],
    ["app#2", "merged", null, null],
  ]);
});

test("lets the user ask Copilot until it passes an open pull request", () => {
  const prs = [
    pull(1, { draft: true, checks: "PENDING" }),
    pull(2, { checks: "SUCCESS", copilot: "unresolved" }),
    pull(3, { copilot: "passed" }),
    pull(4, { copilot: "requested" }),
    pull(5, { state: "MERGED", mergedAt: "2026-11-15T13:00:00Z" }),
    pull(6),
  ];
  assert.deepEqual(cards(prs, {}, (d) => d).filter(canAskCopilot).map((c) => c.label), ["app#1", "app#2", "app#6"]);
});

test("keeps what came of each request to Copilot", async () => {
  const prs = [pull(1), pull(2)];
  const request = async (url: string) => {
    if (url === prs[1].url) throw new Error("could not request Copilot\nmore");
  };
  let asks = await askCopilot(prs[0].url, {}, request);
  asks = await askCopilot(prs[1].url, asks, request);
  assert.deepEqual(asks, { [prs[0].url]: "requested", [prs[1].url]: "could not request Copilot" });
  assert.equal(cards(prs, {}, (d) => d, asks)[1].copilotAsk, "could not request Copilot");
});

test("forgets requests to Copilot for pull requests no longer open", () => {
  assert.deepEqual(stillAsked({ a: "requested", b: "failed" }, ["b", "c"]), { b: "failed" });
});

test("tells whether a request names an open pull request", () => {
  const prs = [{ url: "a", state: "OPEN" }, { url: "b", state: "MERGED" }] as Pull[];
  assert.deepEqual([isOpen(prs, "a"), isOpen(prs, "b"), isOpen(prs, "c"), isOpen(prs, 1)], [true, false, false, false]);
});

test("sorts cards by org, in alphabetical order", () => {
  const prs = [
    pull(1, { repo: "zeta/app" }),
    pull(2, { repo: "Acme/api" }),
    pull(3, { repo: "zeta/web" }),
  ];
  assert.deepEqual(sortByOrg(cards(prs, {}, (d) => d)).map((c) => c.label), ["api#2", "app#1", "web#3"]);
});

test("groups the cards of each lane by stage, in order", () => {
  const prs = [
    pull(1, { state: "MERGED", mergedAt: "2026-11-15T13:00:00Z" }),
    pull(2, { review: "APPROVED" }),
    pull(3, { checks: "PENDING" }),
    pull(4, { checks: "SUCCESS" }),
    pull(5, { draft: true }),
    pull(6, { checks: "FAILURE" }),
  ];
  const lanes = byLane(cards(prs, {}, (d) => d));
  assert.deepEqual(lanes.map((l) => [l.title, l.groups.map((g) => g.cards.map((c) => c.label))]), [
    ["Prep", [["app#5"], ["app#3", "app#6"]]],
    ["Review", [["app#4"]]],
    ["Finish", [["app#2"], ["app#1"]]],
  ]);
});

test("keeps the stages of a lane without cards", () => {
  assert.deepEqual(byLane(cards([pull(1)], {}, (d) => d)).map((l) => l.groups.map((g) => [g.stage, g.cards.length])), [
    [["draft", 0], ["computers", 0]],
    [["approval", 1]],
    [["approved", 0], ["merged", 0]],
  ]);
});

test("counts too many waiting for the user by stage, not by lane", () => {
  const prs = (drafts: number) => Array.from({ length: MINE_MAX + 1 }, (_, i) => pull(i, { draft: i < drafts, checks: "PENDING" }));
  assert.equal(tooMany(cards(prs(MINE_MAX + 1), {}, (d) => d)), true);
  assert.equal(tooMany(cards(prs(MINE_MAX), {}, (d) => d)), false);
});

test("gives each org a color of its own, which it keeps", () => {
  const of = (...orgs: string[]) => orgs.map((o, i) => pull(i, { repo: `${o}/app` }));
  const colors = withOrgColors({}, of("m", "z", "m"));
  assert.deepEqual(colors, { m: 0, z: 1 });
  assert.deepEqual(withOrgColors(colors, of("a")), { m: 0, z: 1, a: 2 });
  assert.deepEqual(cards(of("z", "b"), {}, (d) => d, {}, colors).map((c) => c.orgHue), [orgHue(1), null]);
});

test("keeps the hues of ten orgs apart, and away from red", () => {
  const hues = Array.from({ length: 10 }, (_, n) => orgHue(n)).sort((a, b) => a - b);
  assert.ok(hues[0] >= 25 && hues[9] <= 335, String(hues));
  assert.ok(hues.slice(1).every((h, i) => h - hues[i] >= 15), String(hues));
});
