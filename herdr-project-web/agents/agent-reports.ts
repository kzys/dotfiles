// What the server does with what agents tell it: the scripts that start
// them, their status lines and their hook events.

import { writeFileSync } from "node:fs";
import type { HookHandler } from "./hooks.ts";
import { agentCommand, defaultAgent, instructions, launchDirectory, launchScript, parseAgent, projectDir } from "./launch.ts";
import { percent, resumedText, sessionCwd, statusLine, usageFile } from "./report.ts";

export type AgentReportsDeps = {
  home: string;
  projectRoot: string;
  dotfiles: string;
  stateDir: string;
  // Remembers that the project in dir, if any, works in the checkout
  // holding cwd, if any.
  noteCheckout: (dir: string | null, cwd: string) => void;
  // Tells that the projects shown may have changed.
  projectsChanged: () => void;
  // Labels a Herdr terminal with the session it runs, or none if "".
  labelSession: (terminal: string, session: string) => void;
};

const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Acts on what agents tell the server, with deps. */
export class AgentReports {
  private deps: AgentReportsDeps;

  constructor(deps: AgentReportsDeps) {
    this.deps = deps;
  }

  /** Returns the script that starts the agent herdr-project asks for, in
   * form, what it posted, creating its project if it needs one. */
  launch(form: URLSearchParams): string {
    const { home, projectRoot, dotfiles, stateDir } = this.deps;
    const { agent, argv } = parseAgent(form.getAll("arg"), () => defaultAgent(dotfiles));
    const now = new Date();
    const [directory, origin] = launchDirectory(form.get("cwd") ?? home, projectRoot, home, argv, now);
    const pid = Number(form.get("pid"));
    const command = agentCommand(agent, argv, directory, origin, { dotfiles, stateDir, pid });
    if (origin) this.deps.noteCheckout(directory, origin);
    // Its hooks name a session only from its first message on. Without
    // one, drop what an earlier session in this terminal left.
    const terminal = form.get("terminal");
    if (agent === "codex" && terminal) this.deps.labelSession(terminal, argv[0] === "--resume" ? (argv[1] ?? "") : "");
    return launchScript(directory, command);
  }

  /** Returns the status line for data, the status Claude Code posted,
   * leaving its usage for the picker. */
  statusReport(data: any): string {
    const { projectRoot } = this.deps;
    const pct = percent(data);
    if (pct === null) return "";
    this.deps.noteCheckout(projectDir(data.workspace?.project_dir || data.cwd || "", projectRoot), sessionCwd(data));
    const usage = usageFile(data, projectRoot);
    if (usage) {
      try {
        writeFileSync(usage[0], `${usage[1]}\n`);
      } catch {}
    }
    return `${statusLine(data, pct, Date.now() / 1000, clock)}\n`;
  }

  /** Acts on a hook event, returning what to add to the agent's context. */
  onHook: HookHandler = async ({ agent, event, terminal }, data) => {
    // An agent may have committed or gone into a checkout, which the
    // watches don't see.
    this.deps.projectsChanged();
    // Claude keeps files that tell this; Codex doesn't.
    if (agent === "codex" && terminal && (event === "SessionStart" || event === "UserPromptSubmit") && typeof data.session_id === "string") {
      this.deps.labelSession(terminal, data.session_id);
    }
    if (agent !== "claude" || event !== "SessionStart" || data.source !== "resume" || typeof data.cwd !== "string") return "";
    const dir = projectDir(data.cwd, this.deps.projectRoot);
    return dir ? resumedText(dir, instructions(this.deps.dotfiles)) : "";
  };
}
