import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createServer } from "node:net";
import { answers, bindSockets, retryDelay, serverArgs, serverEnv, stateDirOf } from "./watch.ts";

const env = () => ({ HOME: "/home/me", XDG_STATE_HOME: mkdtempSync(join(tmpdir(), "watch-")) });

test("finds the state directory", () => {
  assert.equal(stateDirOf({ HOME: "/h" }), "/h/.local/state/herdr-project");
  assert.equal(stateDirOf({ HOME: "/h", XDG_STATE_HOME: "/s" }), "/s/herdr-project");
});

test("binds the socket, which stays when closed here once handed on", async () => {
  const path = join(env().XDG_STATE_HOME, "run/server.sock");
  // One left by an earlier run.
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "");
  const bound = await bindSockets(path);
  assert.ok(bound);
  assert.equal(await answers(path), true);
  await new Promise((resolve) => bound.socket.close(resolve));
  assert.ok(existsSync(path));
});

test("leaves the socket to a server already answering on it", async (t) => {
  const path = join(env().XDG_STATE_HOME, "server.sock");
  const running = createServer().listen(path);
  t.after(() => running.close());
  await new Promise((resolve) => running.once("listening", resolve));
  assert.equal(await bindSockets(path), null);
});

test("lets one of those starting together bind the socket", async (t) => {
  const path = join(env().XDG_STATE_HOME, "server.sock");
  const bound = await Promise.all([bindSockets(path, 0), bindSockets(path, 0)]);
  t.after(() => bound.forEach((b) => (b?.socket.close(), b?.page?.close())));
  assert.equal(bound.filter((b) => b).length, 1);
});

test("waits longer each time the server fails to start", () => {
  assert.deepEqual([1, 2, 3, 5, 9].map(retryDelay), [1000, 2000, 4000, 10_000, 10_000]);
});

test("runs the server as the watcher", () => {
  const web = mkdtempSync(join(tmpdir(), "web-"));
  assert.deepEqual(serverArgs(web).slice(-1), [join(web, "main.ts")]);
  assert.deepEqual(
    serverEnv({ A: "1" }, ["org"], "/dev/pts/1"),
    { A: "1", HERDR_PROJECT_ORGS: '["org"]', HERDR_PROJECT_TTY: "/dev/pts/1" },
  );
});
