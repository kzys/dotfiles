// The Herdr app, whose terminals herdr-core runs: reading its panes and
// agents with hc, and opening the picker's rows with herdr-app commands.

import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type AppPane, canTake } from "./pane.ts";

// herdr-core names some agents by their app, not their command.
const AGENTS: Record<string, string> = { "claude-code": "claude" };

/** Runs a command and returns its parsed JSON output. Raises if it fails. */
export type Json = (command: string, args: string[]) => Promise<any>;

// A busy or closed app shouldn't hang the picker.
const json: Json = async (command, args) => JSON.parse((await promisify(execFile)(command, args, { timeout: 10_000 })).stdout);

/** Returns the IDs of running Claude Code sessions by process ID, from the
 * files Claude Code keeps for them in directory. */
export function claudeSessions(directory = join(homedir(), ".claude/sessions")): Map<number, string> {
  const found = new Map<number, string>();
  let names: string[] = [];
  try {
    names = readdirSync(directory).filter((n) => n.endsWith(".json"));
  } catch {}
  for (const name of names) {
    try {
      const { pid, sessionId } = JSON.parse(readFileSync(join(directory, name), "utf8"));
      if (typeof pid === "number" && typeof sessionId === "string") found.set(pid, sessionId);
    } catch {}
  }
  return found;
}

/** Returns the parent process ID of each process in text, as ps -A -o
 * pid=,ppid= prints them. */
export function psParents(text: string): Map<number, number> {
  const parents = new Map<number, number>();
  for (const m of text.matchAll(/^\s*(\d+)\s+(\d+)\s*$/gm)) parents.set(Number(m[1]), Number(m[2]));
  return parents;
}

// Every process's parent as ps last listed them, where there is no /proc,
// and when, as one listing answers many questions at once.
let listed: { at: number; parents: Map<number, number> } | null = null;
const LISTED_MS = 1000;

/** Returns the parent process ID of process pid, or null if it can't be
 * read, as once it has ended: from /proc, or where there is none, as on
 * macOS, from ps, listed at most once a second. */
export function procParent(pid: number): number | null {
  if (existsSync("/proc/self/stat")) {
    try {
      // The name, in parentheses, may hold spaces; the parent comes after it.
      const ppid = Number(readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.split(" ")[1]);
      return Number.isInteger(ppid) ? ppid : null;
    } catch {
      return null;
    }
  }
  if (!listed || Date.now() - listed.at >= LISTED_MS) {
    let parents = new Map<number, number>();
    try {
      parents = psParents(execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", timeout: 5000, maxBuffer: 16 << 20 }));
    } catch {
      // A failed listing is kept too, so that a hung ps stalls only once.
    }
    listed = { at: Date.now(), parents };
  }
  return listed.parents.get(pid) ?? null;
}

/** Returns the ID of the Claude session in terminal, as hc get describes
 * it, from sessions (by process ID), or undefined: the one Claude runs in
 * front, or that the program in front runs as its child, as herdr-router
 * does. parent returns a process's parent, as procParent does. */
export function terminalSession(
  terminal: any, sessions: Map<number, string>, parent: (pid: number) => number | null = procParent,
): string | undefined {
  const pid = terminal?.foreground?.pid;
  if (!pid) return undefined;
  if (sessions.has(pid)) return sessions.get(pid);
  for (const [child, session] of sessions) if (parent(child) === pid) return session;
  return undefined;
}

/** Returns the ID of the session agent runs in terminal, as hc get
 * describes it, or "" if unknown: a Claude one from sessions, as
 * terminalSession does with parent, or a Codex one from the label
 * labelSession gives. */
function agentSession(
  agent: string, terminal: any, sessions: Map<number, string>, parent: (pid: number) => number | null = procParent,
): string {
  if (agent === "codex") return terminal.labels?.session ?? "";
  return agent === "claude" ? (terminalSession(terminal, sessions, parent) ?? "") : "";
}

/** Returns the panes among terminals, as hc get describes them, that show
 * in a space of the Herdr app, each an agent if agentOf names its app,
 * with its session, as agentSession finds it with sessions and parent.
 * herdr-core knows sessions and roles only as labels. */
function spacePanes(
  terminals: any[], agentOf: (terminal: any) => string | undefined, sessions: Map<number, string>,
  parent: (pid: number) => number | null,
): AppPane[] {
  return terminals.filter((t) => t.state === "live" && t.labels?.["herdr.space"]).map((t) => {
    const app = agentOf(t);
    const agent = app ? (AGENTS[app] ?? app) : null;
    return {
      pane_id: t.address,
      workspace_id: t.labels["herdr.space"],
      tab_id: t.labels["herdr.tab"],
      cwd: t.foreground?.cwd || t.cwd,
      agent,
      agent_status: t.status?.state,
      agent_session: agent ? { value: agentSession(agent, t, sessions, parent) } : null,
      terminal_title: t.title || undefined,
      ...(t.labels.role ? { role: t.labels.role } : {}),
    };
  });
}

/** Returns the panes among terminals, each as hc get describes it with the
 * agent hc ls reports, as spacePanes does. Unlike appStatusPanes, a
 * terminal is an agent as soon as hc ls says so. */
export function appListedPanes(
  terminals: any[], sessions: Map<number, string>, parent: (pid: number) => number | null = procParent,
): AppPane[] {
  return spacePanes(terminals, (t) => t.agent, sessions, parent);
}

/** Returns herdr-core's live terminals on this machine, each as hc get
 * describes it with the agent hc ls reports. A terminal that ends while
 * this reads it is left out, or, if all, raises instead, so that a
 * terminal missing from the list surely isn't there. */
export async function appTerminals(run: Json = json, all = false): Promise<any[]> {
  const listed: any[] = (await run("hc", ["ls", "--json"])).terminals;
  const terminals = await Promise.all(listed.map((t) =>
    run("hc", ["get", t.address, "--json"]).then((got) => ({ ...got, agent: t.agent }), (e) => {
      if (all) throw e;
      return null;
    })));
  return terminals.filter((t) => t);
}

/** Returns the panes of the Herdr app's spaces on this machine, as
 * appListedPanes does. */
export async function appPanes(run: Json = json, sessions = claudeSessions()): Promise<AppPane[]> {
  return appListedPanes(await appTerminals(run), sessions);
}

/** Returns the panes among terminals, as appTerminals reads them, as
 * spacePanes does. A terminal is an agent only while its program reports a
 * status. */
export function appStatusPanes(
  terminals: any[], sessions: Map<number, string>, parent: (pid: number) => number | null = procParent,
): AppPane[] {
  return spacePanes(terminals, (t) => t.status?.app, sessions, parent);
}

/** Reports whether the agent in terminal, as hc get describes it, can
 * take a message now, as canTake says. hc send refuses to type into one
 * blocked on a dialog too. */
export function appAgentTakes(terminal: any): boolean {
  const app = terminal?.status?.app;
  return canTake(terminal?.status?.state, AGENTS[app] ?? app);
}

/** A space of the Herdr app, as herdr-app ls lists it. */
export type AppSpace = { id: string; name: string; folder: string; machine: string | null };

/** Returns the Herdr app's spaces, read with run. */
export async function appSpaces(run: Json = json): Promise<AppSpace[]> {
  return (await run("herdr-app", ["ls"])).spaces;
}

/** Returns, for each space of this machine among spaces whose folder
 * nameOf finds a name for, other than the one applied last gave it, that
 * name, and whether giving it takes a rename. applied holds names by space
 * id, so that a name the user gives a space stays until nameOf finds a new
 * one. */
export function spaceNames(
  spaces: AppSpace[], applied: Record<string, string>, nameOf: (folder: string) => string | null,
): { id: string; name: string; rename: boolean }[] {
  return spaces.flatMap((s) => {
    const name = s.machine === null && s.folder ? nameOf(s.folder) : null;
    return name && applied[s.id] !== name ? [{ id: s.id, name, rename: s.name !== name }] : [];
  });
}

/** Runs the Herdr app command name with args and returns what it made. */
export type AppCommand = (name: string, args: object) => Promise<any>;

/** Runs a Herdr app command, as AppCommand describes, with herdr-app do. */
export const appCommand: AppCommand = (name, args) => json("herdr-app", ["do", name, JSON.stringify(args)]);

/** How the picker opens a row in the Herdr app: focusing the pane it runs
 * in, or running line in a new tab of space, or in a new space named name,
 * if not null, with folder as its directory. */
export type AppOpener = {
  focus: (pane: string) => Promise<unknown>;
  tab: (space: string, folder: string, line: string) => Promise<unknown>;
  space: (folder: string, name: string | null, line: string) => Promise<unknown>;
};

/** Returns the Herdr app as an AppOpener, with command running its
 * commands. */
export function appOpener(command: AppCommand = appCommand): AppOpener {
  const argv = (line: string) => ["sh", "-c", line];
  return {
    focus: (pane) => command("pane.focus", { terminal: pane }),
    tab: (space, folder, line) => command("tab.new", { space, folder, argv: argv(line) }),
    space: (folder, name, line) => command("space.new", { folder, ...(name ? { name } : {}), argv: argv(line) }),
  };
}

const run = (command: string, args: string[]) => promisify(execFile)(command, args, { timeout: 10_000 });

/** Returns the session in terminal, "" if unknown, if it runs an agent that
 * can take a message right now, as appAgentTakes says, or else null. Text
 * sent to anything else could answer a prompt, or run in a shell. */
export async function appReady(terminal: string): Promise<string | null> {
  const now = await json("hc", ["get", terminal, "--json"]);
  const app = now.status?.app ?? "";
  return appAgentTakes(now) ? agentSession(AGENTS[app] ?? app, now, claudeSessions()) : null;
}

/** Labels terminal with the ID of the session it runs, or none if "". */
export const labelSession = (terminal: string, session: string) => run("hc", ["label", "--", terminal, `session=${session}`]);

/** Types text into terminal and presses Enter. */
export async function appSend(terminal: string, text: string) {
  // Text starting with "-" would be read as an option.
  await run("hc", ["send", terminal, "--", text]);
}

/** Brings terminal to the front. */
export const appFocus = (terminal: string) => run("herdr-app", ["do", "agent.focus", "--terminal", terminal]);
