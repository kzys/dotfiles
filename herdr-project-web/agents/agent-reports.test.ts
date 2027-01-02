import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AgentReports } from "./agent-reports.ts";

test("gives a resumed session in a project its instructions again", async () => {
  const root = mkdtempSync(join(tmpdir(), "herdr-project-reports-"));
  const projectRoot = join(root, "project");
  const project = join(projectRoot, "20261001-a");
  mkdirSync(join(project, "wt"), { recursive: true });
  let changes = 0;
  const reports = new AgentReports({
    home: root, projectRoot, dotfiles: dirname(dirname(import.meta.dirname)), stateDir: join(root, "state"),
    noteCheckout: () => {}, projectsChanged: () => changes++, labelSession: () => {},
  });
  const resumed = await reports.onHook({ agent: "claude", event: "SessionStart", terminal: "" }, { source: "resume", cwd: join(project, "wt") });
  assert.match(resumed, new RegExp(`its project's directory is \`${project}\``));
  // Only resumed Claude sessions in a project, but every event may have changed the projects.
  assert.equal(await reports.onHook({ agent: "claude", event: "SessionStart", terminal: "" }, { source: "startup", cwd: project }), "");
  assert.equal(await reports.onHook({ agent: "claude", event: "SessionStart", terminal: "" }, { source: "resume", cwd: root }), "");
  assert.equal(await reports.onHook({ agent: "codex", event: "Stop", terminal: "" }, { cwd: project }), "");
  assert.equal(changes, 4);
});

test("labels a Codex session's terminal as it starts and with its messages", async () => {
  const root = mkdtempSync(join(tmpdir(), "herdr-project-reports-"));
  const project = join(root, "project/20261001-a");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(root, "default-agent"), "codex\n");
  const labels: string[][] = [];
  const reports = new AgentReports({
    home: root, projectRoot: dirname(project), dotfiles: root, stateDir: join(root, "state"),
    noteCheckout: () => {}, projectsChanged: () => {}, labelSession: (...label) => labels.push(label),
  });
  const launch = (terminal: string, ...args: string[]) =>
    reports.launch(new URLSearchParams([["cwd", project], ["pid", "1"], ["terminal", terminal], ...args.map((a) => ["arg", a])]));
  launch("t1", "--agent", "codex", "--resume", "c1");
  assert.match(launch("t2"), /exec 'codex' '--sandbox' 'workspace-write'/);
  launch("", "--agent", "codex");
  assert.match(launch("t3", "--agent", "claude", "--resume", "s1"), /exec 'claude'/);
  writeFileSync(join(root, "default-agent"), "claude\n");
  assert.match(launch("t3"), /exec 'claude'/);
  assert.deepEqual(labels.splice(0), [["t1", "c1"], ["t2", ""]]);
  await reports.onHook({ agent: "codex", event: "UserPromptSubmit", terminal: "t2" }, { session_id: "c2" });
  await reports.onHook({ agent: "codex", event: "UserPromptSubmit", terminal: "" }, { session_id: "c3" });
  await reports.onHook({ agent: "claude", event: "UserPromptSubmit", terminal: "t3" }, { session_id: "s1" });
  assert.deepEqual(labels, [["t2", "c2"]]);
});
