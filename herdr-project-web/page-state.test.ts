import assert from "node:assert/strict";
import { test } from "node:test";
import { type PageFacts, pageState } from "./page-state.ts";

const project = (dir: string, title: string) => ({ dir, readme: `---\ntitle: ${title}\n---\n`, notes: [], worktrees: [], files: [] });

const facts = (over: Partial<PageFacts> = {}): PageFacts => ({
  appPanes: [
    { pane_id: "t1", workspace_id: "sp1", cwd: "/p/a", agent: "claude", agent_status: "idle", agent_session: { value: "s1" } },
    { pane_id: "t2", workspace_id: "sp1", cwd: "/p/b", agent: "claude", agent_status: "working", agent_session: { value: "s2" } },
  ],
  appRead: true,
  watched: null,
  projects: [project("/p/a", "A"), project("/p/b", "B")],
  acting: null,
  ...over,
});
const unread = { appPanes: [], appRead: false };

test("shows the projects with their panes", () => {
  const state = pageState(facts());
  assert.deepEqual(state.projects.map((p) => [p.title, p.panes.map((q) => q.id)]), [["A", ["t1"]], ["B", ["t2"]]]);
  assert.deepEqual(state.agents, { t1: "idle", t2: "working" });
  assert.equal("controls" in state, false);
  assert.equal(pageState(facts(unread)).agents, null);
});

test("shows what the watcher's server acts on, telling undelivered only once the panes have been read", () => {
  const queued = { t1: [{ id: "1", text: "hi", at: 1, session: "old" }] };
  const acting = { queued, board: [], asks: [] };
  const state = pageState(facts({ acting }));
  assert.deepEqual(state.controls, { t1: { queued: queued.t1 }, t2: { queued: [] } });
  assert.deepEqual(state.undelivered?.map((u) => u.pane), ["t1"]);
  assert.deepEqual(state.board, []);
  assert.deepEqual(pageState(facts({ ...unread, acting })).undelivered, []);
});

test("tells an agent asked gone only once the panes have been read", () => {
  const asked = (pane: string, message: string) => ({ pane, label: pane, message, token: pane, reply: null });
  const asks = [{ id: "1", text: "q", at: 1, agents: [asked("t1", "m1"), asked("t9", "m2")] }];
  const statuses = (over: object) => pageState(facts({ ...over, acting: { queued: {}, board: [], asks } }))
    .asks?.[0].agents.map((a) => a.status);
  assert.deepEqual(statuses({}), ["asked", "gone"]);
  assert.deepEqual(statuses(unread), ["asked", "asked"]);
});
