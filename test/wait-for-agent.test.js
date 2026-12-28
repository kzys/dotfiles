import assert from "node:assert/strict";
import { test } from "node:test";
import extension from "../pi/agent/extensions/wait-for-agent.js";

const RETRY_MS = 5;
const settle = () => new Promise((resolve) => setTimeout(resolve, RETRY_MS * 6));

/** Starts the extension in a stand-in for pi whose session has entries.
 * mode is how pi runs. end(address) ends the hc wait for it. */
function start(entries = [], mode = "tui") {
  const handlers = {};
  const running = new Map();
  const s = { entries, sent: [], idle: true, running: () => [...running.keys()] };
  const pi = {
    on: (name, handler) => { handlers[name] = handler; },
    registerTool: (tool) => { s.wait = async (address) => (await tool.execute("id", { address })).content[0].text; },
    appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }),
    sendMessage: ({ content }) => s.sent.push(content),
    exec: (_command, [, address], { signal }) => new Promise((resolve) => {
      const finish = (code) => { running.delete(address); resolve({ stdout: `${address} output\n`, stderr: "", code }); };
      running.set(address, finish);
      signal.addEventListener("abort", () => finish(1));
    }),
  };
  extension(pi, RETRY_MS);
  handlers.session_start({}, { mode, isIdle: () => s.idle, sessionManager: { getBranch: () => entries } });
  s.end = (address) => running.get(address)(0);
  s.shutdown = () => handlers.session_shutdown({});
  return s;
}

test("sends a message when a wait ends, and can wait again", async () => {
  const s = start();
  assert.equal(await s.wait("t1"), "Waiting for t1.");
  assert.equal(await s.wait("t1"), "Already waiting for t1.");
  assert.deepEqual(s.sent, []);
  s.end("t1");
  await settle();
  assert.deepEqual(s.sent, ["The wait for t1 ended with exit code 0:\nt1 output"]);
  assert.equal(await s.wait("t1"), "Waiting for t1.");
  s.shutdown();
});

test("holds the message back while pi is busy", async () => {
  const s = start();
  await s.wait("t1");
  s.idle = false;
  s.end("t1");
  await settle();
  assert.deepEqual(s.sent, []);
  s.idle = true;
  await settle();
  assert.equal(s.sent.length, 1);
});

test("a session that starts again waits for what is left", async () => {
  const before = start();
  await before.wait("t1");
  await before.wait("t2");
  await before.wait("t3");
  before.end("t1");
  await settle();
  // Ended, but not told yet.
  before.idle = false;
  before.end("t2");
  await settle();
  before.shutdown();
  await settle();
  assert.equal(before.sent.length, 1);
  assert.deepEqual(before.running(), []);

  const after = start(before.entries);
  assert.deepEqual(after.running(), ["t2", "t3"]);
  after.shutdown();
});

test("refuses to wait where pi exits after the turn", async () => {
  const s = start([], "print");
  await assert.rejects(s.wait("t1"), /print mode/);
  assert.deepEqual(s.running(), []);
  s.shutdown();
});
