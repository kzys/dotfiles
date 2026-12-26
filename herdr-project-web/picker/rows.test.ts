import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  type PaneRecord, type PlanDeps, choices, notes, paneRecords, plan, rowNotes, transcriptPath,
} from "./rows.ts";
import { transcriptDir } from "../agents/sessions.ts";

const temp = () => mkdtempSync(join(tmpdir(), "rows-"));
const pane = (o: Partial<PaneRecord>): PaneRecord => ({ agent: "claude", workspace: "w1", cwd: "/x", pane: "w1:p1", session: "", role: "", ...o });

function project(root: string, name: string, front = "") {
  const dir = join(root, name);
  mkdirSync(dir);
  if (front !== null) writeFileSync(join(dir, "README.md"), `---\n${front}---\n`);
  return dir;
}

function transcript(home: string, dir: string, id: string, text: string) {
  mkdirSync(transcriptDir(dir, home), { recursive: true });
  writeFileSync(join(transcriptDir(dir, home), `${id}.jsonl`), text);
}

test("reads the app's panes", () => {
  assert.deepEqual(paneRecords([{
    pane_id: "w1:p1", workspace_id: "w1", cwd: "/x", agent: "claude", agent_session: { value: "s" }, role: "main",
  }]), [{ agent: "claude", workspace: "w1", cwd: "/x", pane: "w1:p1", session: "s", role: "main" }]);
});

test("lists running projects first, then open ones, newest first, with their sessions", () => {
  const home = temp();
  const root = temp();
  project(root, "20260101-a", "title: Old\n");
  const closed = project(root, "20260301-c", "title: Done\nclosed: x\n");
  const busy = project(root, "20260102-b", "title: Busy\n");
  transcript(home, busy, "s1", `${JSON.stringify({ type: "ai-title", aiTitle: "Work" })}\n`);
  writeFileSync(join(busy, "claude-s1.json"), '{"used_percentage": 12.7}');
  const rows = choices([pane({ cwd: join(busy, "sub"), session: "s1" })], root, [
    { id: "c1", cwd: busy, updated_at: 1, title: "Codex  work" },
  ], home);
  assert.deepEqual(rows.map((r) => r[0]), ["new", "project", "session", "session", "project", "project"]);
  assert.match(rows[1][3], /^20260102-b {2}Busy$/);
  assert.equal(rows[2][2], "claude:s1");
  assert.match(rows[2][3], /^ {2}● claude +\d\d-\d\d \d\d:\d\d +12% {2}Work$/);
  const [mark, agent, at, used, heading] = rows[2][4] ?? [];
  assert.deepEqual([mark, agent, used, heading], ["●", "claude", "12%", "Work"]);
  assert.match(at, /^\d\d-\d\d \d\d:\d\d$/);
  assert.deepEqual(rows[1][4], ["20260102-b", "Busy"]);
  assert.match(rows[3][3], /codex .*Codex work$/);
  assert.match(rows[4][3], /Old$/);
  assert.equal(rows[5][1], closed);
  assert.match(rows[5][3], /Done \(closed\)$/);
});

test("says when a project has no notes or title", () => {
  const root = temp();
  mkdirSync(join(root, "bare"));
  project(root, "untitled");
  mkdirSync(join(root, ".hidden"));
  mkdirSync(join(root, "_router"));
  const rows = choices([], root, [], temp());
  assert.deepEqual(rows.slice(1).map((r) => r[3]), ["untitled  (no title)", "bare  (no notes)"]);
});

const report = (role: string) => `${JSON.stringify({ message: { content: [{
  type: "tool_use", input: { command: `hc label "$HC_TERMINAL_ID" role=${role}` },
}] } })}\n`;

test("shows a session's role's notes, or all of them", () => {
  const home = temp();
  const dir = temp();
  writeFileSync(join(dir, "README.md"), "readme\n");
  writeFileSync(join(dir, "AGENT-a.md"), "a\n");
  writeFileSync(join(dir, "AGENT-main.md"), "main\n");
  transcript(home, dir, "s1", report("main"));
  assert.equal(notes(dir), "readme\na\nmain\n");
  assert.equal(notes(dir, "none"), "readme\na\nmain\n");
  assert.equal(notes(""), "");
  assert.equal(rowNotes("session", dir, "claude:s1", home), "main\n");
  assert.equal(rowNotes("project", dir, "", home), "readme\na\nmain\n");
});

const deps = (over: Partial<PlanDeps> = {}): PlanDeps => ({
  background: async () => null, stop: async () => true, transcript: () => null, now: () => new Date(2026, 10, 4), ...over,
});

test("focuses a running session", async () => {
  const panes = [pane({ session: "s1", pane: "w2:p3" })];
  assert.deepEqual(await plan(["session", "/p", "claude:s1", ""], "claude", panes, "/projects", "/b/hp", deps()), { focus: "w2:p3" });
});

test("resumes a saved session with its own agent in its project's workspace", async () => {
  const panes = [pane({ cwd: "/p/sub", workspace: "w9" })];
  assert.deepEqual(await plan(["session", "/p", "codex:s1", ""], "codex", panes, "/projects", "/b/hp", deps()), {
    workspace: "w9", directory: "/p", command: "'/b/hp' --agent 'codex' --resume 's1'",
  });
});

test("takes over a session with another agent, even a running one", async () => {
  const panes = [pane({ session: "s1", cwd: "/p", workspace: "w9" })];
  const found = deps({
    transcript: (agent, dir, sid) => `/${agent}${dir}/${sid}.jsonl`,
    stop: async () => assert.fail("stopped the session"),
  });
  const row = ["session", "/p", "claude:s1", ""] as [string, string, string, string];
  const codex = await plan(row, "codex", panes, "/projects", "/b/hp", found) as { workspace: string; directory: string; command: string };
  assert.deepEqual([codex.workspace, codex.directory], ["w9", "/p"]);
  assert.match(codex.command, /^'\/b\/hp' --agent 'codex' 'Take over .* claude session .*`\/claude\/p\/s1\.jsonl`/);
  const opencode = await plan(row, "opencode", panes, "/projects", "/b/hp", found) as { command: string };
  assert.match(opencode.command, /--agent 'opencode' --prompt 'Take over/);
  await assert.rejects(plan(row, "codex", panes, "/projects", "/b/hp", deps()), /no transcript/);
});

test("finds a session's transcript", () => {
  const home = temp();
  transcript(home, "/p", "s1", "");
  const codex = [{ id: "c1", cwd: "/p", updated_at: 1, rollout_path: "/r.jsonl" }];
  assert.equal(transcriptPath("claude", "/p", "s1", codex, home), join(transcriptDir("/p", home), "s1.jsonl"));
  assert.equal(transcriptPath("claude", "/p", "gone", codex, home), null);
  assert.equal(transcriptPath("codex", "/p", "c1", codex, home), "/r.jsonl");
  assert.equal(transcriptPath("codex", "/p", "gone", codex, home), null);
});

test("starts the selected agent in a project, or a new one", async () => {
  assert.deepEqual(await plan(["project", "/p", "", ""], "opencode", [], "/projects", "/b/hp", deps()), {
    workspace: null, directory: "/p", command: "'/b/hp' --agent 'opencode'",
  });
  const root = temp();
  const made = await plan(["new", "", "", ""], "claude", [], root, "/b/hp", deps());
  assert.ok(made && "directory" in made && made.directory.startsWith(`${root}/20261104-`));
});

test("takes over a background session: resuming an idle one, attaching otherwise", async () => {
  const row = ["session", "/p", "claude:s1", ""] as [string, string, string, string];
  const stopped: string[] = [];
  const idle = deps({ background: async () => ["b1", "idle"], stop: async (id) => (stopped.push(id), true) });
  assert.match((await plan(row, "claude", [], "/x", "/b/hp", idle) as { command: string }).command, /--resume 's1'$/);
  assert.deepEqual(stopped, ["b1"]);
  const busy = deps({ background: async () => ["b1", "working"] });
  assert.equal((await plan(row, "claude", [], "/x", "/b/hp", busy) as { command: string }).command, "claude attach 'b1'");
  const stuck = deps({ background: async () => ["b1", "idle"], stop: async () => false });
  assert.equal((await plan(row, "claude", [], "/x", "/b/hp", stuck) as { command: string }).command, "claude attach 'b1'");
});
