import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { percent, resumedText, statusLine, usageFile } from "./report.ts";

const temp = () => mkdtempSync(join(tmpdir(), "report-"));

test("reads the context usage, or works it out", () => {
  assert.equal(percent({ context_window: { used_percentage: 12.7 } }), 12);
  assert.equal(percent({ context_window: {
    current_usage: { input_tokens: 1000, cache_read_input_tokens: 49000 }, context_window_size: 200000,
  } }), 25);
  assert.equal(percent({ context_window: { used_percentage: "x" } }), null);
  assert.equal(percent({ context_window: { current_usage: {} } }), null);
  assert.equal(percent({}), null);
});

test("shows every part of the status", () => {
  const data = {
    context_window: { context_window_size: 1000000 },
    model: { display_name: "Opus" },
    effort: { level: "high" },
    prompt_cache: { warm: true, expires_at: 1600 },
    rate_limits: { five_hour: { used_percentage: 33.3, resets_at: 5000 }, seven_day: { used_percentage: 5 } },
  };
  assert.equal(statusLine(data, 12, 1000, () => "04:00"), "12% of 1M ctx · Opus (high) · cache 10m · 5h 33% (04:00) · 7d 5%");
});

test("leaves out what the status doesn't say", () => {
  assert.equal(statusLine({}, 3, 0, () => ""), "3% ctx");
  assert.equal(statusLine({ context_window: { context_window_size: 200000 }, prompt_cache: { warm: false } }, 3, 0, () => ""),
               "3% of 200k ctx · cache cold");
});

test("leaves the usage in the session's project only", () => {
  const projects = temp();
  mkdirSync(join(projects, "p"));
  const data = { session_id: "s", cwd: join(projects, "p"), context_window: { used_percentage: 9, context_window_size: 100 } };
  assert.deepEqual(usageFile(data, projects), [
    join(projects, "p/claude-s.json"), '{"used_percentage":9,"context_window_size":100}',
  ]);
  assert.equal(usageFile({ ...data, cwd: temp() }, projects), null);
  assert.equal(usageFile({ ...data, session_id: "" }, projects), null);
  assert.equal(usageFile({ ...data, cwd: join(projects, "gone") }, projects), null);
});

test("tells a resumed session its project's directory and instructions", () => {
  assert.match(resumedText("/p/a", "rules"), /^This session resumed; its project's directory is `\/p\/a`\.[\s\S]*\n\nrules$/);
});
