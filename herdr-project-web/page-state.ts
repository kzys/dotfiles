// The page's state, as a function of what the server knows, reading
// nothing itself.

import { type AgentView, type Queued, undelivered } from "./agents/agents.ts";
import { type Ask, askViews } from "./ask/ask.ts";
import type { Card } from "./pulls/board.ts";
import type { AppPane } from "./herdr/pane.ts";
import { type ProjectRead } from "./project/project.ts";
import { type Watched, agentStates, stateOf } from "./state.ts";

/** What the page's state comes from. */
export type PageFacts = {
  // The Herdr app's panes, and whether they have been read yet.
  appPanes: AppPane[];
  appRead: boolean;
  // What the checks found, or null before any has.
  watched: Watched | null;
  // The projects shown, as readProject reads them.
  projects: ProjectRead[];
  // What only the watcher's server, which acts on agents, shows: the
  // messages queued for each agent, the pull requests' board and the
  // questions asked of every agent; null for another server.
  acting: { queued: Record<string, Queued[]>; board: Card[]; asks: Ask[] } | null;
};

/** Returns the state for the page from facts. */
export function pageState(facts: PageFacts) {
  const { acting, appPanes, appRead } = facts;
  const state = stateOf(facts.watched, facts.projects, appRead ? appPanes : null);
  if (!acting) return state;
  const sessions = Object.fromEntries(appPanes.filter((p) => p.agent).map((p) => [p.pane_id, p.agent_session?.value ?? ""]));
  const controls: Record<string, AgentView> = {};
  for (const pane of Object.keys(agentStates(appPanes))) controls[pane] = { queued: acting.queued[pane] ?? [] };
  // Only once the panes have been read can one be told gone.
  const present = (pane: string) => Object.hasOwn(sessions, pane) || !appRead;
  const lost = appRead ? undelivered(acting.queued, sessions) : [];
  return {
    ...state, controls, undelivered: lost, board: acting.board,
    asks: askViews(acting.asks, acting.queued, new Set(lost.flatMap((u) => u.messages.map((m) => m.id))), present),
  };
}
