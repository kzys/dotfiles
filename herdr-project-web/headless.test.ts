import assert from "node:assert/strict";
import { test } from "node:test";
import { connected, connectors, structured } from "./headless.ts";
import { checkQueue } from "./checks/queues.ts";

test("reads structured output", () => {
  const found = [{ channel_id: "C1" }];
  assert.deepEqual(structured({ structured_output: { conversations: found } }, "conversations"), found);
  assert.throws(() => structured({ is_error: true, result: "denied" }, "conversations"), /denied/);
  assert.throws(() => structured({ result: "no schema" }, "conversations"));
});

test("checks only sources with connectors", async () => {
  const listing =
    "Checking MCP server health…\n\n" +
    "claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected\n" +
    "claude.ai Slack: https://mcp.slack.com/mcp - ! Needs authentication\n" +
    "claude.ai Linear: https://mcp.linear.app/mcp - ✔ Connected\n" +
    "local: npx server - ✔ Connected\n";
  const names = connected(listing);
  assert.deepEqual([...names].sort(), ["Gmail", "Linear"]);
  let checked = 0;
  const check = async () => {
    checked++;
    return [{ label: "a" }];
  };
  const now = () => new Date("2026-10-16T09:00:00Z");

  assert.deepEqual(await checkQueue("Linear", "Linear", names, check, now, 60_000), {
    title: "Linear",
    section: { title: "Linear", at: "2026-10-16T09:00:00.000Z", next: "2026-10-16T09:01:00.000Z",
               lines: [], entries: [{ label: "a" }] },
  });
  // Without the connector, nothing runs, and there is no section.
  assert.deepEqual(await checkQueue("Slack", "Slack", names, check, now, 60_000),
                   { title: "Slack", section: null });
  // Listing failed, or the check did: say so.
  const failed = await checkQueue("Slack", "Slack", null, check, now, 60_000);
  assert.deepEqual(failed.section?.lines, ["Cannot list the claude.ai connectors."]);
  const broken = await checkQueue("Slack", "Gmail", names, async () => { throw new Error("no\nmore"); }, now, 60_000);
  assert.deepEqual(broken.section?.lines, ["Cannot check Slack: Error: no"]);
  assert.equal(checked, 1);
  assert.equal(await connectors("false"), null);
});
