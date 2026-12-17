// Finding the user's active Linear issues, by asking a headless Claude
// session that has the Linear connector.

import { mkdirSync } from "node:fs";
import * as headless from "../headless.ts";
import type { Item } from "../project/inbox.ts";
import { type NotesText, type Owner, escapeRegExp, ownedItem, projectName, projectOf } from "./owners.ts";
import { day } from "../day.ts";

// The claude.ai connector the headless session needs.
export const CONNECTOR = "Linear";

const SCHEMA = {
  type: "object",
  required: ["issues"],
  properties: { issues: { type: "array", items: {
    type: "object",
    required: ["identifier", "title", "state", "url", "updated_at", "summary", "waiting_on_me"],
    properties: {
      identifier: { type: "string" },
      title: { type: "string" },
      state: { type: "string" },
      url: { type: "string" },
      updated_at: { type: "string" },
      summary: { type: "string" },
      waiting_on_me: { type: "boolean" },
      links: { type: "array", items: { type: "string" } },
    },
  } } },
};

const TOOLS = [
  "mcp__claude_ai_Linear__list_issues",
  "mcp__claude_ai_Linear__get_issue",
  "mcp__claude_ai_Linear__list_comments",
  "mcp__claude_ai_Linear__get_user",
];

export type Issue = {
  identifier: string;
  title: string;
  state: string;
  url: string;
  updated_at: string;
  summary: string;
  waiting_on_me: boolean;
  links?: string[];
};

/** Returns what to ask Claude for the issues assigned to the user, and
 * those they created that changed since the date createdSince, reading
 * the comments of those that changed since recentSince. */
export function prompt(createdSince: Date, recentSince: Date): string {
  return (
    "List my active Linear issues: issues assigned to me that are not " +
    "completed or canceled, and issues I created that were updated since " +
    `${day(createdSince)} and are not completed or canceled. For each ` +
    `issue updated since ${day(recentSince)}, read its comments. ` +
    "waiting_on_me is true when someone else commented after my last " +
    "comment and asks or tells me something or mentions me, or the issue " +
    `was assigned to me since ${day(recentSince)}. summary is one ` +
    "line saying what is pending. updated_at is the ISO time of the last " +
    "update. links are the GitHub pull request URLs attached to or " +
    "mentioned in the issue. Do not change anything."
  );
}

/** Returns the user's active Linear issues as the headless Claude session
 * in stateDir reports them. Raises if it fails. */
export function fetch(stateDir: string): Promise<Issue[]> {
  const now = Date.now();
  return headless.ask(stateDir, prompt(new Date(now - 14 * 86400_000), new Date(now - 3 * 86400_000)),
                      SCHEMA, TOOLS, "issues");
}

/** Returns the project working on issue, as projectOf finds it from texts
 * and prOwners: the one whose notes mention its identifier, else that of
 * a pull request it links to. */
export function owner(issue: Issue, texts: NotesText[], prOwners: Record<string, Owner | null>): Owner | null {
  const pattern = new RegExp(`(?<![\\w-])${escapeRegExp(issue.identifier)}(?!\\d)`);
  return projectOf(pattern, issue.links, texts, prOwners);
}

/** Returns issues, those waiting on the user first, then the latest
 * updated. */
function ordered(issues: Issue[]): Issue[] {
  const latest = [...issues].sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
  return latest.sort((a, b) => Number(!a.waiting_on_me) - Number(!b.waiting_on_me));
}

/** Returns issues as rows for other viewers, in the order of ordered, with
 * the name of their project from owners (by identifier). */
export function entries(issues: Issue[], owners: Record<string, Owner | null>) {
  return ordered(issues).map((i) => {
    const found = owners[i.identifier];
    return {
      label: i.identifier, title: i.title, note: i.summary, detail: i.state, url: i.url || null,
      waiting: i.waiting_on_me, project: found ? projectName(found.project) : null,
      projectDir: found?.project ?? null,
    };
  });
}

/** Checks the Linear issues once with fetchIssues, run in stateDir, and
 * returns the rows of entries and inbox items for the issues waiting on the
 * user. texts are the projects' notes, and prOwners the projects of pull
 * requests by url. */
export async function poll(
  texts: NotesText[],
  stateDir: string,
  prOwners: Record<string, Owner | null>,
  fetchIssues: (stateDir: string) => Promise<Issue[]> = fetch,
): Promise<{ rows: unknown[]; items: Item[] }> {
  mkdirSync(stateDir, { recursive: true });
  const found = await fetchIssues(stateDir);
  const owners = Object.fromEntries(found.map((i) => [i.identifier, owner(i, texts, prOwners)]));
  const items = found
    .filter((i) => i.waiting_on_me)
    .map((i) => ownedItem(owners[i.identifier], "linear", `${i.identifier}: ${i.summary}`));
  return { rows: entries(found, owners), items };
}
