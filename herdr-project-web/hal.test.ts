import assert from "node:assert/strict";
import { test } from "node:test";
import { halMessage } from "./hal.ts";

test("has HAL say what needs attention first", () => {
  const ok = { connected: true, running: true, stale: false };
  assert.equal(halMessage(ok), "");
  assert.match(halMessage({ ...ok, stale: true }), /stopped reporting/);
  assert.match(halMessage({ ...ok, running: false, stale: true }), /isn't running/);
  assert.match(halMessage({ ...ok, connected: false, running: false }), /Can't reach the server/);
});
