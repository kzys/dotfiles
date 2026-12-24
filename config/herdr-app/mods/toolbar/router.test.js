import assert from "node:assert/strict";
import { test } from "node:test";
import { SPACE, routerStart } from "./router.js";

const space = (id, over) => ({ id, name: SPACE, named: true, machine: null, ...over });
const terminal = (address, inSpace, argv, role) =>
  ({ address, state: "live", labels: { "herdr.space": inSpace, role }, foreground: { argv } });
const ROUTER = ["/bin/sh", "/home/me/bin/herdr-router"];

test("makes the space when there is none on this computer", () => {
  assert.deepEqual(routerStart([], []), { kind: "space" });
  assert.deepEqual(routerStart([space("a", { machine: "vps" })], []), { kind: "space" });
});

test("uses the shell the space was left with", () => {
  for (const argv of [["/bin/zsh", "-i"], ["-zsh"], ["bash", "--norc"]]) {
    assert.deepEqual(routerStart([space("a")], [terminal("t1", "a", argv)]), { kind: "shell", address: "t1" });
  }
});

test("a label left on a shell doesn't count as the router", () => {
  assert.deepEqual(routerStart([space("a")], [terminal("t1", "a", ["zsh"], "router")]), { kind: "shell", address: "t1" });
});

test("leaves a space that runs something alone", () => {
  assert.equal(routerStart([space("a")], [terminal("t1", "a", ["vim"])]), null);
  assert.equal(routerStart([space("a")], [terminal("t1", "a", ["zsh", "-ic", "vim"])]), null);
  assert.equal(routerStart([space("a")], [terminal("t1", "a", ["zsh"]), terminal("t2", "a", ["vim"])]), null);
});

test("starts nothing while the router runs in any space", () => {
  const router = terminal("t2", "b", ROUTER, "router");
  assert.equal(routerStart([space("b", { name: "other" })], [router]), null);
  assert.equal(routerStart([space("a"), space("b")], [terminal("t1", "a", ["zsh"]), router]), null);
});
