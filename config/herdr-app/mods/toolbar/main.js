// Draws nothing. In the layout for what needs a mod that is always there:
// it opens what waits on the user when keys send toolbar.inbox, and starts
// the router, if none runs, when it loads: when the app starts, and when
// the layout is switched to. Its block has no height but can't be hidden:
// a hidden one doesn't start or get commands.
import { View, div } from "gpui-kit";
import { run, openOverlay, nextCommand, checking, machines, spaces, terminals, hc, home, notify } from "herdr";
import { SPACE, routerStart } from "./router.js";

// How long after loading to look for the router, for terminals lost
// in a reboot to come back first.
const ROUTER_MS = 5000;

/** Opens what waits on the user in the project picker. */
function inbox() {
  openOverlay({ mod: "project-picker", props: { inbox: true }, kind: "dialog", width: 0.8, height: 0.6 });
}

/** Starts the router in its space, unless it runs or something else does
 * there. It leaves the shown space alone, as the user may be typing. */
async function startRouter() {
  const how = routerStart(spaces(), terminals());
  if (how?.kind === "space") run("space.new", { name: SPACE, folder: home(), argv: ["herdr-router"], machine: "", focus: false });
  if (how?.kind !== "shell") return;
  const r = await hc(["send", how.address, "herdr-router"]);
  if (r.code !== 0) notify({ title: "Couldn't start the Chief of Staff", body: (r.stderr || r.stdout).trim(), level: "error" });
}

export default class Toolbar extends View {
  init(_props, cx) {
    cx.spawn(async () => {
      for (;;) if ((await nextCommand()) === "inbox") inbox();
    });
    if (!checking()) this.awaitRouter(cx);
  }

  // Starts the router once this computer's spaces are known: before that,
  // it would look like there is none.
  awaitRouter(cx) {
    cx.timer.after(ROUTER_MS, (cx) => {
      if (machines().find((m) => m.name === null)?.layout === "ready") cx.spawn(startRouter);
      else this.awaitRouter(cx);
    });
  }

  render() {
    return div();
  }
}
