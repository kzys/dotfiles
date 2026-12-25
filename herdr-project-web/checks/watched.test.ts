import assert from "node:assert/strict";
import { test } from "node:test";
import { watchedFrom } from "./watched.ts";

test("puts what the checks found together", () => {
  const prs = { title: "Pull requests", at: "2026-10-16T09:00:00.000Z", lines: ["a"] };
  const linear = { title: "Linear", at: "2026-10-16T09:01:00.000Z", lines: ["b"] };
  // One without a section shows none.
  assert.deepEqual(
    watchedFrom([
      { title: "Pull requests", section: prs },
      { title: "Linear", section: linear },
      { title: "Slack", section: null },
    ], ["https://github.com/o/r/pull/1"]),
    {
      sections: [prs, linear],
      urls: ["https://github.com/o/r/pull/1"],
      at: prs.at,
    },
  );
  assert.equal(watchedFrom([{ title: "Slack", section: null }], []).at, null);
});
