// The server's routes that give the Herdr app's project picker its rows
// and open them.

import type { Hono } from "hono";
import { appOpener, appPanes } from "../herdr/app.ts";
import { jsonBody, limit, only } from "../http.ts";
import { type PlanDeps, choices, inboxChoices, open, paneRecords, plan, rowNotes } from "./rows.ts";
import { codexSessions } from "../agents/sessions.ts";
import type { State } from "../state.ts";

/** What the picker's routes need of the server. */
export type PickerServer = {
  // The page's state as last sent, for the inbox.
  page: () => State;
  projectRoot: string;
  // herdr-project, which starts agents.
  launcher: string;
  planDeps: PlanDeps;
};

/** Adds the picker's routes to routes, for server: its rows, a row's
 * notes and opening a row, which only requests that allowed lets through
 * may do. */
export function routePicker(routes: Hono, server: PickerServer, allowed: (headers: Headers) => boolean) {
  const panes = async () => paneRecords(await appPanes());
  routes.get("/picker", async (c) => c.json(c.req.query("inbox") !== undefined
    ? inboxChoices(await panes(), codexSessions(), server.page())
    : choices(await panes(), server.projectRoot, codexSessions())));
  routes.get("/picker/notes", (c) => c.text(rowNotes(c.req.query("kind") ?? "", c.req.query("dir") ?? "", c.req.query("session") ?? "")));
  routes.post("/picker/open", limit(), only(allowed), async (c) => {
    const { row, agent } = await jsonBody(c);
    // Panes as they are now, not as last read: going by old ones could
    // resume a session that already runs.
    const planned = await plan(row, agent, await panes(), server.projectRoot, server.launcher, server.planDeps);
    await open(planned, appOpener());
    return c.body(null, 204);
  });
}
