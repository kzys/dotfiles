// The panes of the Herdr app, and what their agents' states mean.

/** Reports whether an agent with status, as Herdr reports it, waits for
 * its next message. */
export const isFree = (status: string | null | undefined) => status === "idle" || status === "done";

/** Reports whether agent, with status, as Herdr reports them, can take a
 * message now: idle, or, for Claude Code, which takes what is typed while
 * it works into its turn, working. Not one blocked on a prompt, which
 * typed text could answer, nor one whose status isn't known; nor another
 * agent at work, which may not queue what is typed. */
export const canTake = (status: string | null | undefined, agent: string | null | undefined) =>
  isFree(status) || (status === "working" && agent === "claude");

/** A terminal that shows in a space of the Herdr app. */
export type AppPane = {
  pane_id: string;
  // The space it is in.
  workspace_id: string;
  tab_id?: string;
  cwd?: string;
  agent?: string | null;
  agent_session?: { value?: string } | null;
  agent_status?: string;
  // The title its terminal shows, like what the agent is working on.
  terminal_title?: string;
  // The role its agent reported.
  role?: string;
};
