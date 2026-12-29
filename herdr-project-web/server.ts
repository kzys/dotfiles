// A localhost-only page showing the open projects, their agents and what
// the watcher's checks found, updated as they check and files change.

import { execFile } from "node:child_process";
import { type FSWatcher, openSync, readFileSync, watch, writeSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, relative } from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { type SSEStreamingApi, streamSSE } from "hono/streaming";
import { type AgentActions, type Queued, Outbox, fromPage, routeAgents } from "./agents/agents.ts";
import * as github from "./github/poll.ts";
import * as pullSection from "./checks/github-section.ts";
import { type PullChecked, PullRequests } from "./github/watch.ts";
import { BoardStore, boardCards } from "./pulls/board-store.ts";
import { canTake } from "./herdr/pane.ts";
import { hookServer, listenOn } from "./agents/hooks.ts";
import { jsonBody, limit } from "./http.ts";
import { ask as headlessAsk, connectors } from "./headless.ts";
import * as linear from "./checks/linear.ts";
import { notesTexts } from "./checks/owners.ts";
import { NESTED_PATHS, PAGE_PATHS } from "./pages.ts";
import { checkQueue } from "./checks/queues.ts";
import { Schedule } from "./schedule.ts";
import { batch } from "@preact/signals-core";
import { AGAIN, effect } from "./store.ts";
import { Facts, type FactValues } from "./facts.ts";
import { AgentReports } from "./agents/agent-reports.ts";
import { defaultAgent } from "./agents/launch.ts";
import { Asks, askees, summarizeAll } from "./ask/ask.ts";
import { type AsksServer, routeAsks, routeReplies } from "./ask/routes.ts";
import { Namer } from "./agents/naming.ts";
import { pageState } from "./page-state.ts";
import { appCommand, appFocus, appReady, appSend, appSpaces, appStatusPanes, claudeSessions, labelSession } from "./herdr/app.ts";
import { CoreFeed } from "./herdr/core.ts";
import { background, transcriptPath } from "./picker/rows.ts";
import { routeDiff } from "./diff/routes.ts";
import { routeFiles } from "./project/routes.ts";
import { routeLearnings } from "./learnings/routes.ts";
import { routePulls } from "./pulls/routes.ts";
import { type PickerServer, routePicker } from "./picker/routes.ts";
import { claudeSessionDirs, codexSessionDirs, codexSessions } from "./agents/sessions.ts";
import * as slack from "./checks/slack.ts";
import { loadState, saveState } from "./statefile.ts";
import { checkoutOf, linkCheckout, projectDirs, readProjects } from "./project/project.ts";
import { type State, type Watched, agentStates } from "./state.ts";
import { watchedFrom } from "./checks/watched.ts";

const here = import.meta.dirname;
const home = homedir();
const stateDir = join(process.env.XDG_STATE_HOME || join(home, ".local/state"), "herdr-project");
const projectRoot = join(home, "project");
const reposRoot = join(home, "repos");
const port = Number(process.env.PORT || 9000);
// The GitHub organizations whose pull requests to watch, or all if none,
// when this is the watcher's server. Only that one checks, so that
// another doesn't tell the user and agents twice.
const orgs: string[] | null = process.env.HERDR_PROJECT_ORGS ? JSON.parse(process.env.HERDR_PROJECT_ORGS) : null;

// The commit the server runs.
let version = "unknown";
try {
  const { stdout } = await promisify(execFile)("git", ["rev-parse", "--short", "HEAD"], { cwd: here, timeout: 5000 });
  version = stdout.trim();
} catch {}

// Bundle the page and its styles once at start; they are small enough to
// keep in memory.
const outdir = join(here, "out");
const bundle = await build({
  entryPoints: [join(here, "app.tsx")],
  outdir,
  bundle: true,
  // Mermaid, which only a page with a diagram loads, goes in chunks of its own.
  splitting: true,
  format: "esm",
  minify: true,
  write: false,
  jsx: "automatic",
  jsxImportSource: "preact",
  define: { VERSION: JSON.stringify(version) },
});
const types: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
};
const assets: Record<string, [string, string | Uint8Array]> = {
  "/": ["text/html; charset=utf-8", readFileSync(join(here, "index.html"))],
};
// The page shows the view at each of its other paths.
for (const path of PAGE_PATHS) assets[path] = assets["/"];
for (const f of bundle.outputFiles)
  assets[`/${relative(outdir, f.path)}`] = [types[extname(f.path)] ?? "application/octet-stream", f.contents];

const clients = new Set<SSEStreamingApi>();
const logError = (e: unknown) => console.error("herdr-project-web:", e);

// What came of asking Copilot to review each pull request, and the orgs'
// colors.
const boardStore = new BoardStore(stateDir, logError);

// What the server knows, which its sources set and from which the page and
// what the server does derive.
const facts = new Facts(boardStore.state);

/** Calls set now and after each change that source tells of. */
function follow(source: { subscribe(listener: () => void): void }, set: () => void) {
  set();
  source.subscribe(set);
}

// The checks, in the order the page shows what they found.
const ORDER = ["Pull requests", "Slack", "Linear"];

// The questions asked of every agent from the page, and their replies.
const asks = new Asks(join(stateDir, "asks.json"));
follow(asks, () => facts.setAsks(asks.all()));
// One answer to each question from its replies, made by a headless Claude
// soon after replies come in, so that those close together go in one.
const SUMMARY_SCHEMA = { type: "object", required: ["answer"], properties: { answer: { type: "string" } } };
const summaries = new Schedule(
  () => summarizeAll(asks, (prompt) => headlessAsk(stateDir, prompt, SUMMARY_SCHEMA, [], "answer")),
  { every: 3_600_000, start: !!orgs, onError: logError },
);
const outbox = new Outbox(join(stateDir, "outbox.json"), appSend, appReady);
follow(outbox, () => facts.setQueued(outbox.all()));
// The checkouts under ~/repos each project's agents went into, by project.
const linksPath = join(stateDir, "checkouts.json");
const links = (loadState(linksPath) as Record<string, string[]> | null) ?? {};
// The page's state as last sent, set before the server listens.
let last = "";

/** Returns the page's state from facts. */
const pageOf = (facts: FactValues) => pageState({
  ...facts,
  watched: watched(facts),
  acting: orgs
    ? { queued: facts.queued, board: boardCards(facts.pulls, facts.board), asks: facts.asks }
    : null,
});

/** Returns what the checks found, or null before any has. */
function watched({ found, pulls }: FactValues): Watched | null {
  const ours = ORDER.flatMap((t) => found.get(t) ?? []);
  return ours.length ? watchedFrom(ours, pulls?.urls ?? []) : null;
}

// The Herdr app's agents, from herdr-core as they change, keeping the last
// ones while hc fails.
new CoreFeed({
  terminals: (terminals) => {
    facts.setAppPanes(appStatusPanes(terminals, claudeSessions()));
  },
  doc: (name) => {
    if (name === "herdr-app") facts.spacesChanged();
  },
  subscribed: () => facts.spacesChanged(),
  onError: logError,
});

// The connected claude.ai connectors; the queues start together, so one
// listing a minute serves both.
let listing: [number, Promise<Set<string> | null>] | null = null;
function connected(): Promise<Set<string> | null> {
  if (!listing || Date.now() - listing[0] > 60_000) listing = [Date.now(), connectors()];
  return listing[1];
}

// Check Slack and Linear every half hour, in the background since Claude
// takes a while, starting once the pull requests have been checked, whose
// projects they use.
const QUEUE_INTERVAL = 1_800_000;
const queues: [string, string, (texts: ReturnType<typeof notesTexts>) => Promise<unknown[]>][] = [
  ["Slack", slack.CONNECTOR, (texts) => slack.poll(texts, stateDir, pulls.latest()?.owners ?? {})],
  ["Linear", linear.CONNECTOR, (texts) => linear.poll(texts, stateDir, pulls.latest()?.owners ?? {})],
];
const queueChecks = queues.map(([title, connector, check]) => new Schedule(async () => {
  const names = await connected();
  facts.setFound(title, await checkQueue(title, connector, names, () => check(notesTexts(projectRoot)),
                                         () => new Date(), QUEUE_INTERVAL));
}, { every: QUEUE_INTERVAL, start: false, onError: logError }));

// The watcher's terminal, which shows the pull requests.
let tty: number | null = null;
try {
  if (orgs && process.env.HERDR_PROJECT_TTY) tty = openSync(process.env.HERDR_PROJECT_TTY, "w");
} catch (e) {
  logError(e);
}

// Check the pull requests five minutes after each check ends, or 15s after
// asked, keeping the URLs the page links when one fails.
const PR_INTERVAL = 300_000;
const pulls = new PullRequests(
  () => github.poll(projectRoot, join(stateDir, "pull-requests.json"), orgs!),
  showPullCheck,
  { every: PR_INTERVAL, soon: 15_000, start: !!orgs, onError: logError },
);
let queuing = false;

/** Shows a check of the pull requests: on the page, on the watcher's
 * terminal and in what the board keeps. */
function showPullCheck({ at, error, last }: PullChecked) {
  const check = error ? null : last;
  const shown = pullSection.shown(at, new Date(Date.now() + PR_INTERVAL), check, error);
  batch(() => {
    if (check) boardStore.update(check);
    facts.setPulls(last);
    facts.setFound(shown.title, shown);
  });
  if (tty !== null)
    try {
      writeSync(tty, `\x1b[H\x1b[2J${pullSection.screen(shown.title, at, shown.section!.lines)}`);
    } catch {} // The page still shows them.
  if (queuing) return;
  queuing = true;
  for (const q of queueChecks) q.refresh();
}

/** Checks the pull requests soon, showing when on the page. */
function checkPullRequestsSoon() {
  const next = pulls.checkSoon();
  const shown = facts.found.value.get("Pull requests");
  if (shown?.section && next) facts.setFound(shown.title, { ...shown, section: { ...shown.section, next: next.toISOString() } });
}
/** Tells that the projects shown may have changed. */
const projectsChanged = () => facts.touchProjects();
let timer: ReturnType<typeof setTimeout> | undefined;
function changed() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    rewatch();
    projectsChanged();
  }, 100);
}

// Watch ~/project and each project in it, but not their worktrees, which can
// hold many files.
const watchers = new Map<string, FSWatcher>();
function rewatch() {
  const wanted = new Set([projectRoot, ...projectDirs(projectRoot)]);
  for (const [dir, w] of watchers)
    if (!wanted.has(dir)) {
      w.close();
      watchers.delete(dir);
    }
  for (const dir of wanted) {
    if (watchers.has(dir)) continue;
    try {
      watchers.set(dir, watch(dir, changed));
    } catch {} // Not there yet; the next change looks again.
  }
}
rewatch();
// Catch what the watches miss, such as ~/project appearing, even while
// changes keep putting the debounced read off.
setInterval(() => {
  rewatch();
  projectsChanged();
}, 30_000);

// Other names for this address come from DNS rebinding, which would let
// any site read the page.
const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

const agentActions: AgentActions = {
  outbox,
  known: (pane) => Object.hasOwn(agentStates(facts.appPanes.value), pane),
  session: (pane) => facts.appPanes.value.find((p) => p.pane_id === pane)?.agent_session?.value,
  focus: appFocus,
};

const dotfiles = dirname(here);
const launcher = join(dotfiles, "bin/herdr-project");

// What the picker's routes need.
const picker: PickerServer = {
  projectRoot,
  launcher,
  defaultAgent: () => defaultAgent(dotfiles),
  planDeps: {
    background,
    stop: (id: string) => promisify(execFile)("claude", ["stop", id]).then(() => true, () => false),
    transcript: (agent, directory, sid) => transcriptPath(agent, directory, sid, codexSessions()),
    now: () => new Date(),
  },
};

const page = new Hono();
page.use(async (c, next) => (hosts.has(c.req.header("host") ?? "") ? next() : c.body(null, 403)));
page.onError((e, c) => (e instanceof HTTPException ? e.getResponse() : c.json({ error: e.message }, 500)));
// The pull requests' board, which only the watcher's server keeps, and
// only the page may change.
routePulls(page, { latest: () => pulls.latest(), board: boardStore, checkSoon: checkPullRequestsSoon },
  (headers) => !!orgs && fromPage(headers, hosts));
// Only the watcher's server, which delivers them, and only the page.
routeAgents(page, agentActions, (headers) => !!orgs && fromPage(headers, hosts));
// Asking every agent, which only the watcher's server, which delivers the
// questions, does, and only from the page.
const asksServer: AsksServer = {
  asks,
  askees: () => askees(facts.appPanes.value, (JSON.parse(last) as State).projects),
  queue: (pane, text, session) => outbox.add(pane, text, session),
  changed: () => summaries.refresh(10_000),
};
routeAsks(page, asksServer, (headers) => !!orgs && fromPage(headers, hosts));
page.get("/api/state", (c) => c.body(last, 200, { "Content-Type": "application/json" }));
page.get("/api/version", (c) => c.json({ version, pid: process.pid }));
page.get("/api/events", (c) => streamSSE(c, async (stream) => {
  const closed = new Promise<void>((resolve) => (stream.aborted ? resolve() : stream.onAbort(resolve)));
  // Queued in order, and with the client added at once, so that no update
  // comes before them or is missed.
  for (const message of [{ event: "version", data: JSON.stringify(version) }, { data: last }]) {
    stream.writeSSE(message).catch(() => {});
  }
  clients.add(stream);
  await closed;
  clients.delete(stream);
}));
// The files of the projects the page lists.
routeFiles(page, { projectRoot });
routeLearnings(page, reposRoot);
// The page's diffs. Only requests from the page's origin may set a base.
routeDiff(page, {
  projectRoot, reposRoot, bases: () => pulls.latest()?.bases ?? {},
}, (headers) => fromPage(headers, hosts));
// Also on the page's port, for the Herdr app's picker, which can't reach
// the socket. Only requests from the page's origin may open a row.
routePicker(page, picker, (headers) => fromPage(headers, hosts));
for (const [path, [type, body]] of Object.entries(assets)) page.get(path, (c) => c.body(body, 200, { "Content-Type": type }));
// The views under the paths that nest, as /projects/<dir>.
for (const path of NESTED_PATHS) page.get(`${path}/*`, (c) => c.body(assets["/"][1], 200, { "Content-Type": assets["/"][0] }));

const server = createServer(getRequestListener(page.fetch));

// The watcher's sockets, which it keeps across restarts, as file
// descriptors, if it passed them.
const pageFd = Number(process.env.HERDR_PROJECT_PAGE_FD) || null;
const socketFd = Number(process.env.HERDR_PROJECT_SOCKET_FD) || null;

// Only this machine: the page shows private work.
const namer = new Namer({ stateDir, projectRoot, spaces: () => appSpaces(), command: appCommand, onError: logError });
facts.setProjects(readProjects(projectRoot, home, links), namer.names());
last = JSON.stringify(pageOf(facts.all.value));
server.listen(pageFd ? { fd: pageFd } : { port, host: "127.0.0.1" }, () => console.log(`herdr-project-web on http://127.0.0.1:${port}/`));

/** Remembers that the project in dir, if any, works in the checkout holding
 * cwd, if any, so that the page links its diff. */
function noteCheckout(dir: string | null, cwd: string) {
  const checkout = checkoutOf(cwd, home);
  if (!dir || !checkout || !linkCheckout(links, dir, checkout)) return;
  try {
    saveState(linksPath, links);
  } catch (e) {
    logError(e);
  }
  projectsChanged();
}

const reports = new AgentReports({
  home, projectRoot, dotfiles, stateDir, noteCheckout, projectsChanged,
  labelSession: (terminal, session) => void labelSession(terminal, session).catch(logError),
});

// What follows from the facts, each when what it depends on changes.

// The projects shown, read again when they may have changed.
effect(() => facts.projectsChanged.value, () => facts.setProjects(readProjects(projectRoot, home, links), namer.names()), {
  onError: logError,
});

// The page, sent to it as it changes.
effect(() => JSON.stringify(pageOf(facts.all.value)), (next) => {
  last = next;
  for (const stream of clients) stream.writeSSE({ data: next }).catch(() => {});
}, { onError: logError });

// Only the watcher's server acts on agents and names their places.
if (orgs) {
  // What waits for each agent, sent once it can take it, and again on the
  // next change of anything while some one that can could take is left:
  // not those for another session, which wait for the user.
  effect(() => {
    const panes = facts.appPanes.value;
    const sessions = Object.fromEntries(panes.map((p) => [p.pane_id, p.agent_session?.value ?? ""]));
    const agents = Object.fromEntries(panes.map((p) => [p.pane_id, p.agent ?? ""]));
    return { states: agentStates(panes), sessions, agents, queued: facts.queued.value };
  }, async ({ states, sessions, agents }) => {
    await outbox.deliver(states, agents);
    const takes = (pane: string) => (m: Queued) => !m.session || !sessions[pane] || m.session === sessions[pane];
    if (Object.entries(facts.queued.value).some(([pane, queued]) => canTake(states[pane], agents[pane]) && queued.some(takes(pane)))) {
      throw AGAIN;
    }
  }, { retry: facts.all, onError: logError });
  // The Herdr app's spaces, after their projects' names.
  effect(() => [facts.appSpacesChanged.value, facts.names.value], () => namer.appSpaces(), { onError: logError });
}

// What herdr-project and the picker ask for on the socket.
const socket = new Hono();
socket.onError((e, c) => (e instanceof HTTPException ? e.getResponse() : c.text(e.message, 500)));
socket.post("/launch", limit((c) => c.text("arguments too long", 413)), async (c) =>
  c.text(reports.launch(new URLSearchParams(await c.req.text())))
);
socket.post("/statusline", limit(), async (c) => c.text(reports.statusReport(await jsonBody(c))));
socket.get("/sessions", (c) =>
  // The directories the agent's sessions ran in.
  c.json((c.req.query("agent") || defaultAgent(dotfiles)) === "codex" ? codexSessionDirs(codexSessions()) : claudeSessionDirs())
);
// From an agent that opened or changed a pull request, for the board.
socket.post("/pulls/check", (c) => {
  checkPullRequestsSoon();
  return c.body(null, 202);
});

routePicker(socket, picker, () => true);
// Agents reply to what the page asked them on the socket.
routeReplies(socket, asksServer);

// Only the watcher's server: hooks reach one server, like the checks.
if (orgs) {
  const hookListener = hookServer(reports.onHook, socket);
  if (socketFd) hookListener.listen({ fd: socketFd });
  // Run alone, as with npm start.
  else await listenOn(hookListener, join(stateDir, "run/server.sock"));
}
