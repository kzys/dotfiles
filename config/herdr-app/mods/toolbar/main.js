// A button that restarts the router, shown as Chief of Staff, which reads
// its instructions only when it starts, and moves its space to the top of
// the list. Narrower than 160px, as in a folded sidebar, the button is only
// an icon.
//
// Always in the layout, it also opens what waits on the user when keys send
// toolbar.inbox, and starts the router, if none runs, when it loads: when
// the app starts, and when the layout is switched to. Its block can't be
// hidden: a hidden one doesn't start or get commands.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, theme, openOverlay, nextCommand, checking, machines, spaces, terminals, exec, hc, home, notify } from "herdr";
import { SPACE, atShell, routerSpace, routerStart, runningRouter } from "./router.js";

// How long after loading to look for the router, for terminals lost
// in a reboot to come back first.
const ROUTER_MS = 5000;
// How long the router may take to exit, and how often to look.
const EXIT_MS = 15000;
const EXIT_CHECK_MS = 200;
// How long a new space may take to be listed.
const NEW_SPACE_MS = 1000;
// The first position in the list of spaces.
const TOP = 1;

/** Opens what waits on the user in the project picker. */
function inbox() {
  openOverlay({ mod: "project-picker", props: { inbox: true }, kind: "dialog", width: 0.8, height: 0.6 });
}

/** Asks before restarting the router, as that ends its conversation. */
function askRestart() {
  openOverlay({
    mod: "confirm", kind: "dialog", width: 400, height: 170,
    props: {
      title: "Restart the Chief of Staff?",
      detail: "Its conversation ends, and a new one starts.",
      command: { name: "toolbar.restart" },
    },
  });
}

const failed = (body) => notify({ title: "Couldn't start the Chief of Staff", body, level: "error" });

/** Runs the router in the shell of the terminal at address. */
async function runRouter(address) {
  const r = await hc(["send", address, "herdr-router"]);
  if (r.code !== 0) failed((r.stderr || r.stdout).trim());
}

/** Starts the router in its space, unless it runs or something else does
 * there, and reports whether it tried. It leaves the shown space alone, as
 * the user may be typing. */
async function startRouter() {
  const how = routerStart(spaces(), terminals());
  if (how?.kind === "space") run("space.new", { name: SPACE, folder: home(), argv: ["herdr-router"], machine: "", focus: false });
  if (how?.kind === "shell") await runRouter(how.address);
  return how !== null;
}

const sleep = (cx, ms) => new Promise((resolve) => cx.timer.after(ms, resolve));

/** Moves the router's space, if there is one, to the top of the list. */
function raiseSpace() {
  const id = routerSpace(spaces(), terminals());
  if (id) run("space.move", { id, index: TOP });
}

export default class Toolbar extends View {
  init(_props, cx) {
    this.width = 268;
    // Whether the router is being started, which must not happen twice at once.
    this.starting = false;
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "inbox") inbox();
        if (command === "restart") cx.spawn((cx) => this.exclusively(cx, () => this.restartRouter(cx)));
      }
    });
    if (!checking()) this.awaitRouter(cx);
  }

  /** Runs start, unless something is already starting the router. */
  async exclusively(cx, start) {
    if (this.starting) return;
    this.starting = true;
    cx.notify();
    try {
      await start();
    } catch (e) {
      failed(String(e?.message ?? e));
    } finally {
      this.starting = false;
      cx.notify();
    }
  }

  // Starts the router once this computer's spaces are known: before that,
  // it would look like there is none.
  awaitRouter(cx) {
    cx.timer.after(ROUTER_MS, (cx) => {
      if (machines().find((m) => m.name === null)?.layout === "ready") cx.spawn((cx) => this.exclusively(cx, startRouter));
      else this.awaitRouter(cx);
    });
  }

  /** Moves the router's space to the top, then ends the router and runs it
   * again in the same terminal, or starts it if none runs. */
  async restartRouter(cx) {
    raiseSpace();
    const router = runningRouter(terminals());
    if (!router) {
      if (!(await startRouter())) failed(`${SPACE} has no free shell, or the router runs on another machine.`);
      // The space may be new, and not listed at once.
      await sleep(cx, NEW_SPACE_MS);
      raiseSpace();
      return;
    }
    // Only Claude: herdr-router then clears its labels and leaves the shell.
    const killed = await exec("pkill", ["-TERM", "-P", String(router.foreground.pid), "-x", "claude"]);
    if (killed.code !== 0) return failed(killed.stderr.trim() || "Couldn't find its Claude to stop.");
    for (let waited = 0; waited < EXIT_MS; waited += EXIT_CHECK_MS) {
      await sleep(cx, EXIT_CHECK_MS);
      const t = terminals().find((t) => t.address === router.address);
      if (t && atShell(t)) return runRouter(router.address);
    }
    failed("The running one didn't exit.");
  }

  render() {
    const t = theme();
    const compact = this.width < 160;
    return div().id("root").on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .size_full().px(compact ? 6 : 12).py(6)
      .child(h_flex().id("restart").h(32).w_full().px(10).items_center().justify_center()
        .rounded(8).border_1().border_color(t.input).bg(t.raised).text_color(this.starting ? t.dim : t.foreground).text_size(12.5)
        .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Restart the Chief of Staff").on_click(askRestart)
        .child(compact ? "😺" : this.starting ? "😺 Starting…" : "😺 Restart chief"));
  }
}
