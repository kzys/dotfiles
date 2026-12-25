// Reading what the watcher and the agents' notes say into one state
// for the page.

import type { AppPane } from "./herdr/pane.ts";
import type { Run } from "./github/pullrequest.ts";
import { Project, type ProjectRead, type ProjectView } from "./project/project.ts";

// An open pull request as the watcher lists it.
export type PullRequest = {
  url: string;
  repo: string;
  number: number;
  label: string;
  title: string;
  draft: boolean;
  // The rollup state of its checks, like SUCCESS, or null without any.
  checks: string | null;
  runs: Run[];
  review: string | null;
  project: string | null;
  // The directory of its project.
  projectDir: string | null;
};

export type Section = {
  title: string;
  at: string | null;
  // When the watcher checks again.
  next?: string | null;
  lines: string[];
  // The pull requests the lines list, if the section is about them.
  pullRequests?: PullRequest[];
  // The conversations or issues, if the section is about Slack or Linear.
  entries?: Entry[];
};

// A Slack conversation or a Linear issue.
export type Entry = {
  // Its channel or identifier.
  label: string;
  title: string;
  // What is pending, if title doesn't say.
  note?: string;
  // Its state, like In Progress, if it has one.
  detail?: string;
  url: string | null;
  waiting: boolean;
  // Whether Claude finds nothing left for the user in it, for sources
  // that say.
  done?: boolean;
  project: string | null;
  // The directory of its project.
  projectDir: string | null;
};

// What the watcher found: its sections, the URLs of the open pull requests
// it last found, and when, in ISO 8601.
export type Watched = { sections: Section[]; urls: string[]; at: string | null };

export type State = {
  // What the page shows of each agent besides what Herdr says, by pane.
  controls?: Record<string, import("./agents/agents.ts").AgentView>;
  undelivered?: import("./agents/agents.ts").Undelivered[];
  // The watcher's sections, or null if it hasn't reported any.
  sections: Section[] | null;
  // When the watcher last reported them, in ISO 8601.
  watchedAt: string | null;
  projects: ProjectView[];
  // The URLs of the open pull requests by their labels, like name#N.
  links: Record<string, string>;
  // What each agent pane is doing, like working or idle, by id, or null
  // before the panes have been read.
  agents: Record<string, string> | null;
  // The board of the user's pull requests, from the watcher's server.
  board?: import("./pulls/board.ts").Card[];
  // The questions asked of every agent, newest first, from the watcher's
  // server.
  asks?: import("./ask/ask.ts").AskView[];
};

/** Returns urls, those of pull requests, by their labels: owner/name#N,
 * and name#N as the watcher shows them, unless two share it. */
export function pullRequestLinks(urls: string[]): Record<string, string> {
  const links: Record<string, string> = {};
  const shared = new Set<string>();
  for (const url of urls) {
    const m = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/);
    if (!m) continue;
    links[`${m[1]}/${m[2]}#${m[3]}`] = url;
    const short = `${m[2]}#${m[3]}`;
    if (links[short] && links[short] !== url) shared.add(short);
    links[short] = url;
  }
  for (const label of shared) delete links[label];
  return links;
}

/** Returns what each agent pane in panes is doing, by id. Other panes have
 * none. */
export function agentStates(panes: AppPane[]): Record<string, string> {
  const agents: Record<string, string> = {};
  for (const p of panes) if (p.agent && p.agent_status) agents[p.pane_id] = p.agent_status;
  return agents;
}

/** Returns the state for the page from watched, what the watcher found,
 * projects, the open projects as readProject read them, and panes, or null
 * before they have been read. */
export function stateOf(watched: Watched | null, projects: ProjectRead[], panes: AppPane[] | null): State {
  return {
    sections: watched?.sections ?? null, watchedAt: watched?.at ?? null,
    projects: projects.map((read) => new Project(read, panes ?? []).view()),
    links: pullRequestLinks(watched?.urls ?? []), agents: panes && agentStates(panes),
  };
}
