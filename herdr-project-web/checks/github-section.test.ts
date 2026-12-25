import assert from "node:assert/strict";
import { test } from "node:test";
import { screen, shown } from "./github-section.ts";

test("draws the watcher's screen", () => {
  assert.equal(screen("Pull requests", new Date(2026, 9, 16, 15, 4), ["a", "b"]), "Pull requests at 15:04\na\nb");
  assert.equal(screen("Pull requests", new Date(2026, 9, 16, 9, 5), []), "Pull requests at 09:05");
});

test("shows a failed check", () => {
  const at = new Date("2026-11-19T10:00:00Z");
  const next = new Date("2026-11-19T10:05:00Z");
  assert.deepEqual(shown(at, next, null, "gh: timeout"), {
    title: "Pull requests",
    section: { title: "Pull requests", at: at.toISOString(), next: next.toISOString(), lines: ["Cannot check pull requests: gh: timeout"] },
  });
});
