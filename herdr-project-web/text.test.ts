import assert from "node:assert/strict";
import { test } from "node:test";
import { uniqueKeys } from "./text.ts";

test("numbers repeated keys", () => {
  assert.deepEqual(uniqueKeys(["a", "b", "a", "a"]), ["a", "b", "a#1", "a#2"]);
});
