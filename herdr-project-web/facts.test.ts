import assert from "node:assert/strict";
import { test } from "node:test";
import { effect, signal } from "@preact/signals-core";
import { Facts } from "./facts.ts";
import type { AppPane } from "./herdr/pane.ts";
import type { Found } from "./checks/watched.ts";

const pane = (pane_id: string, agent_status: string): AppPane =>
  ({ pane_id, workspace_id: "w1", agent: "claude", agent_status });

/** Returns how many times facts have changed so far, counting from now. */
function changes(facts: InstanceType<typeof Facts>) {
  let n = -1;
  effect(() => {
    facts.all.value;
    n++;
  });
  return () => n;
}

test("changes nothing for what was read the same again", () => {
  const facts = new Facts(signal({ moves: {}, asks: {}, colors: {} }));
  const panes = [pane("t1", "idle")];
  const found: Found = { title: "Slack", section: null, items: [] };
  facts.setAppPanes(panes);
  facts.setFound("Slack", found);
  facts.setProjects([], [["/p/a", "a"]]);
  const before = facts.appPanes.value;
  facts.setAppPanes(structuredClone(panes));
  assert.equal(facts.appPanes.value, before);
  const changed = changes(facts);
  facts.setFound("Slack", { ...found });
  facts.setProjects([], [["/p/a", "a"]]);
  facts.setPulls(null);
  assert.equal(changed(), 0);
  facts.setFound("Slack", { ...found, title: "Slack!" });
  assert.equal(changed(), 1);
  assert.equal(facts.found.value.get("Slack")?.title, "Slack!");
});

test("reads the Herdr app's panes once, even if there are none", () => {
  const facts = new Facts(signal({ moves: {}, asks: {}, colors: {} }));
  facts.setAppPanes([]);
  assert.equal(facts.appRead.value, true);
  const changed = changes(facts);
  facts.setAppPanes([]);
  assert.equal(changed(), 0);
  facts.setAppPanes([pane("t1", "working")]);
  assert.equal(changed(), 1);
});
