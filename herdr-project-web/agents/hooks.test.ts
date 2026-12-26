import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { promisify } from "node:util";
import { Hono } from "hono";
import { type HookHandler, hookServer, listenOn } from "./hooks.ts";

const shim = join(import.meta.dirname, "../../bin/agent-hook");

/** Starts a hook server on a socket under a new state directory, until t
 * ends, returning both and the events it got. */
async function start(t: TestContext, handle: HookHandler = async () => "", app?: Hono) {
  const state = mkdtempSync(join(tmpdir(), "hk-"));
  const socketPath = join(state, "herdr-project/run/server.sock");
  const got: object[] = [];
  const server = hookServer(async (hook, data) => (got.push({ ...hook, data }), handle(hook, data)), app);
  await listenOn(server, socketPath);
  t.after(() => server.close());
  return { state, socketPath, got };
}

/** Sends a request to the socket, returning its status and body. */
function send(socketPath: string, method: string, path: string, headers: object = {}, body = ""): Promise<[number, string]> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method, path, headers: headers as Record<string, string>, agent: false }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => resolve([res.statusCode!, text]));
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("handles a hook's event by the agent and event in its path", async (t) => {
  const { socketPath, got } = await start(t);
  assert.equal((await send(socketPath, "POST", "/hooks/claude/SessionStart", {}, '{"session_id":"s1"}'))[0], 204);
  assert.equal((await send(socketPath, "POST", "/hooks/codex/Stop", { "X-Terminal": "t1" }))[0], 204);
  assert.deepEqual(got, [
    { agent: "claude", event: "SessionStart", terminal: "", data: { session_id: "s1" } },
    { agent: "codex", event: "Stop", terminal: "t1", data: {} },
  ]);
  for (const path of ["/hooks/nobody/SessionStart", "/hooks/claude", "/hooks/claude/Session-Start"]) {
    assert.equal((await send(socketPath, "POST", path, {}, "{}"))[0], 404, path);
  }
  assert.equal((await send(socketPath, "GET", "/hooks/claude/SessionStart"))[0], 404);
});

test("refuses what isn't a hook's event", async (t) => {
  const { socketPath, got } = await start(t);
  assert.equal((await send(socketPath, "POST", "/hooks/claude/Stop", {}, "not json"))[0], 400);
  assert.equal((await send(socketPath, "POST", "/hooks/claude/Stop", {}, "x".repeat(2 << 20)))[0], 413);
  assert.deepEqual(got, []);
});

test("only this user can reach the socket, and a stale one is replaced", async (t) => {
  const socketPath = join(mkdtempSync(join(tmpdir(), "hk-")), "run/server.sock");
  // Left behind by a run that didn't clean up, as loosely as it likes.
  mkdirSync(dirname(socketPath), { mode: 0o755 });
  writeFileSync(socketPath, "");
  const server = hookServer();
  t.after(() => server.close());
  await listenOn(server, socketPath);
  assert.equal(statSync(dirname(socketPath)).mode & 0o777, 0o700);
  assert.equal((await send(socketPath, "POST", "/hooks/claude/Stop", {}, "{}"))[0], 204);
});

test("the shim posts stdin as the event and prints the server's reply", async (t) => {
  const { state, got } = await start(t, async () => "context\n");
  const run = promisify(execFile)(shim, ["claude", "SessionStart"], { env: { ...process.env, XDG_STATE_HOME: state, HC_TERMINAL_ID: "t2" } });
  run.child.stdin!.end(JSON.stringify({ session_id: "s2" }));
  assert.equal((await run).stdout, "context\n");
  assert.deepEqual(got, [{ agent: "claude", event: "SessionStart", terminal: "t2", data: { session_id: "s2" } }]);
});

test("the shim succeeds with the server down", async () => {
  const env = { ...process.env, XDG_STATE_HOME: mkdtempSync(join(tmpdir(), "hk-")) };
  const run = promisify(execFile)(shim, ["claude", "Stop"], { env });
  run.child.stdin!.end("{}");
  await run;
});

test("a failing hook replies with nothing for the agent's context", async (t) => {
  const app = new Hono();
  app.onError((e, c) => c.text(e.message, 500));
  const { socketPath } = await start(t, async () => { throw new Error("ENOENT"); }, app);
  assert.deepEqual(await send(socketPath, "POST", "/hooks/claude/SessionStart", {}, "{}"), [500, ""]);
});
