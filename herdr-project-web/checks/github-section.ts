// What / and the watcher's pane show of the user's pull requests: a
// section listing the open ones.

import { type Owner, pad } from "./owners.ts";
import type { PullRequest } from "../state.ts";
import type { Found } from "./watched.ts";
import type { PullCheck } from "../github/poll.ts";
import { type PullRequest as Pull, label } from "../github/pullrequest.ts";

const MARKS: Record<string, string> = { SUCCESS: "✓", FAILURE: "✗", ERROR: "✗", PENDING: "…", EXPECTED: "…" };

// An open pull request as the page lists it.
export type Row = Pull & PullRequest;

/** Returns the open pull requests in prs, those with projects first, with
 * their label and the name of their project from owners (by url), as names
 * has it, or null. */
export function listed(
  prs: Pull[],
  owners: Record<string, Owner | null>,
  names: Record<string, string>,
): Row[] {
  const rows = prs
    .filter((pr) => pr.state === "OPEN")
    .map((pr) => {
      const found = owners[pr.url];
      return {
        ...pr,
        label: label(pr),
        project: found ? (names[found.project] ?? null) : null,
        projectDir: found?.project ?? null,
      };
    });
  return rows.sort((a, b) => Number(a.project === null) - Number(b.project === null));
}

/** Returns lines listing rows, as listed returns them, with their checks
 * and project. */
export function table(rows: Row[]): string[] {
  return rows.map(
    (r) =>
      `${MARKS[r.checks ?? ""] ?? " "} ${pad(r.label, 24)} ${pad(r.project ?? "", 20)} ` +
      `${r.title}${r.draft ? " (draft)" : ""}`,
  );
}

/** Returns the rows of listed for what check found, and the lines of table
 * for them. */
export function view(check: PullCheck): { rows: Row[]; lines: string[] } {
  const rows = listed(check.pulls, check.owners, check.names);
  return { rows, lines: table(rows) };
}

/** Returns what the page shows of the pull requests from a check that
 * ran at at, next due at next, and found check, or failed with error. A
 * failed check lists no pull requests. */
export function shown(at: Date, next: Date, check: PullCheck | null, error: string | null): Found {
  const title = "Pull requests";
  const found = check && view(check);
  const lines = found ? found.lines : [`Cannot check pull requests: ${error}`];
  return {
    title,
    section: { title, at: at.toISOString(), next: next.toISOString(), lines, ...(found ? { pullRequests: found.rows } : {}) },
  };
}

/** Returns the text of the watcher's pane for the section titled title,
 * checked at at, with lines: a line naming it and when, in local time,
 * then lines. */
export function screen(title: string, at: Date, lines: string[]): string {
  return [`${title} at ${at.toTimeString().slice(0, 5)}`, ...lines].join("\n");
}
