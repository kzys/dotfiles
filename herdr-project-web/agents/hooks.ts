// Agents' hook events, which they post to a Unix socket so that the
// server knows when they did something. File permissions guard the socket,
// and browsers can't reach it.

import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import { dirname } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { type Context, Hono } from "hono";
import { limit } from "../http.ts";

const AGENTS = new Set(["claude", "codex", "opencode"]);

/** A hook's event: terminal is the Herdr terminal its agent runs in, or
 * "" if none. */
export type Hook = { agent: string; event: string; terminal: string };

// Returns what to add to the agent's context.
export type HookHandler = (hook: Hook, data: any) => Promise<string>;

/** Returns a server for hooks: POST /hooks/:agent/:event takes the event's
 * JSON and replies with what handle returns, for the agent's context. Other
 * requests go to app's own routes. */
export function hookServer(handle: HookHandler = async () => "", app = new Hono()): Server {
  async function post(c: Context, hook: Hook) {
    let data: unknown;
    try {
      const body = await c.req.text();
      data = body ? JSON.parse(body) : {};
    } catch {
      return c.body(null, 400);
    }
    const reply = await handle(hook, data);
    return reply ? c.text(reply) : c.body(null, 204);
  }
  for (const agent of AGENTS) {
    // An error's text would reach the agent's context.
    app.post(`/hooks/${agent}/:event{[A-Za-z]+}`, limit(), (c) =>
      post(c, { agent, event: c.req.param("event"), terminal: c.req.header("x-terminal") ?? "" }).catch(() => c.body(null, 500))
    );
  }
  return createServer(getRequestListener(app.fetch));
}

/** Listens on the socket at path, replacing one left by an earlier run,
 * in a directory only this user can enter. */
export function listenOn(server: Server, path: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  chmodSync(dirname(path), 0o700);
  rmSync(path, { force: true });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
}
