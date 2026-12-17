// What the page says about an open pull request.

import type { Run } from "../github/pullrequest.ts";
import { isFree } from "../herdr/pane.ts";
import type { PullRequest, Section } from "../state.ts";

// What an agent is doing.
export type AgentState = "working" | "blocked" | "idle" | "unknown";

/** Returns what an agent is doing from status, what Herdr says, or
 * "unknown" for a state the page doesn't know. */
export function statusState(status: string | null | undefined): AgentState {
  if (status === "working" || status === "blocked") return status;
  if (isFree(status)) return "idle";
  return "unknown";
}

/** Returns how many of panes are in each state with any, blocked first. */
export function agentCounts(panes: { status: string | null }[]): [AgentState, number][] {
  const states = panes.map((p) => statusState(p.status));
  return (["blocked", "working", "idle", "unknown"] as const)
    .map((s): [AgentState, number] => [s, states.filter((t) => t === s).length])
    .filter(([, n]) => n > 0);
}

/** Returns where pr stands, most pressing first, as a label and its
 * kind: "bad" when it needs fixing, "wait" while checks run or it is a
 * draft, "ok" when it is ready for review, or "done" ready to merge.
 * It goes by each check, as the page shows them, not by GitHub's rollup,
 * which fails on cancelled checks, which the page doesn't count as
 * failing. */
export function readiness(pr: PullRequest): [string, string] {
  const has = (state: Run["state"]) => pr.runs.some((r) => r.state === state);
  if (pr.draft) return ["draft", "wait"];
  if (pr.review === "CHANGES_REQUESTED") return ["changes requested", "bad"];
  if (has("failed")) return ["checks failing", "bad"];
  if (has("running")) return ["checks running", "wait"];
  if (pr.review === "APPROVED") return ["ready to merge", "done"];
  return ["ready for review", "ok"];
}

/** Returns the sections listing pull requests or entries of the project
 * in dir, each with only those. */
export function projectSections(sections: Section[], dir: string): Section[] {
  return sections.flatMap((s) => {
    const pullRequests = s.pullRequests?.filter((p) => p.projectDir === dir);
    const entries = s.entries?.filter((e) => e.projectDir === dir);
    return pullRequests?.length || entries?.length ? [{ ...s, pullRequests, entries }] : [];
  });
}

/** Returns the runs of pr by state, in the order the page shows them. */
export function runsByState(pr: PullRequest): Record<Run["state"], Run[]> {
  const out: Record<Run["state"], Run[]> = {
    failed: [], running: [], passed: [], skipped: [], cancelled: [],
  };
  for (const r of pr.runs) out[r.state]?.push(r);
  return out;
}
