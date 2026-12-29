// The server's routes behind the pull requests' board: asking
// Copilot to review one.

import type { Hono } from "hono";
import * as board from "./board.ts";
import type { BoardStore } from "./board-store.ts";
import { requestCopilot, sharedGitHub } from "../github/api.ts";
import type { PullCheck } from "../github/poll.ts";
import { jsonBody, limit, only } from "../http.ts";

/** What the board's routes need of the server. */
export type PullsServer = {
  // The last check of the pull requests, or null before one.
  latest: () => PullCheck | null;
  // What came of asking Copilot to review each.
  board: BoardStore;
  // Checks the pull requests soon.
  checkSoon: () => void;
};

/** Adds the board's routes to routes, for server, which only requests that
 * allowed lets through may use: asking Copilot to review an open pull
 * request. */
export function routePulls(routes: Hono, server: PullsServer, allowed: (headers: Headers) => boolean) {
  const isOpen = (url: unknown) => board.isOpen(server.latest()?.pulls ?? [], url);
  routes.post("/pulls/copilot", limit(), only(allowed), async (c) => {
    const { url } = await jsonBody(c);
    if (!isOpen(url)) return c.body(null, 404);
    const asked = await server.board.askCopilot(url, (u) => requestCopilot(u, sharedGitHub()));
    // GitHub then lists the request, which decides the stage.
    if (asked) server.checkSoon();
    return c.body(null, asked ? 204 : 502);
  });
}
