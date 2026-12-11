import assert from "node:assert/strict";
import { test } from "node:test";
import { distinctLabels } from "./labels.ts";

test("adds the pane id only to names that are alike", () => {
  assert.deepEqual(distinctLabels([
    { id: "w1:p1", name: "a · agent" },
    { id: "w1:p2", name: "a · main" },
    { id: "w1:p3", name: "a · agent" },
  ]), ["a · agent (w1:p1)", "a · main", "a · agent (w1:p3)"]);
  assert.deepEqual(distinctLabels([]), []);
});
