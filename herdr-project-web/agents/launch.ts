// Working out how to start an agent in its project: where it runs, what
// it is told, and the command that starts it.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const AGENTS = ["claude", "codex", "opencode"] as const;
export type Agent = (typeof AGENTS)[number];

/** Reads the shared default for new sessions and the session directory
 * picker, which supports Claude and Codex. */
export function defaultAgent(dotfiles: string): "claude" | "codex" {
  const agent = readFileSync(join(dotfiles, "default-agent"), "utf8").trim();
  if (agent !== "claude" && agent !== "codex") throw new Error(`invalid default-agent: ${agent}`);
  return agent;
}

/** Returns the agent --agent selects in argv, or the default, and the
 * other arguments. Those after -- are left alone. Raises for an agent it
 * doesn't know. */
export function parseAgent(argv: string[], getDefault: () => Agent): { agent: Agent; argv: string[] } {
  let agent: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    if (argv[i] === "--agent") agent = argv[++i] ?? "";
    else if (argv[i].startsWith("--agent=")) agent = argv[i].slice("--agent=".length);
    else rest.push(argv[i]);
  }
  agent ??= getDefault();
  if (!AGENTS.includes(agent as Agent)) throw new Error(`no such agent: ${agent}`);
  return { agent: agent as Agent, argv: rest };
}

/** Returns path, made absolute, with the symlinks in the part of it that
 * exists resolved. */
function real(path: string): string {
  const parent = dirname(resolve(path));
  try {
    return realpathSync(path);
  } catch {
    return parent === resolve(path) ? parent : join(real(parent), basename(path));
  }
}

/** Reports whether a directory named name, directly under the projects
 * directory, is a project: those starting with . are hidden, and those
 * starting with _ are kept for other uses, such as the router's. */
export function isProject(name: string): boolean {
  return !name.startsWith(".") && !name.startsWith("_");
}

/** Returns the project directory directly under projects that holds cwd,
 * or null if cwd isn't in one. Symlinks in either path don't matter. */
export function projectDir(cwd: string, projects: string): string | null {
  if (!cwd) return null;
  const rel = relative(real(projects), real(cwd));
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  const name = rel.split(sep)[0];
  return isProject(name) ? join(projects, name) : null;
}

/** Returns where an agent started in cwd with argv runs, as the directory,
 * or null for a new project under projects, and the directory it was
 * started from, which it should also work in, or null. Only a new
 * session, started with no arguments or with a first argument that isn't
 * an option, its first message, outside a project gets one; one started
 * with options, such as resuming a session, stays in cwd. An agent's
 * subcommand, such as claude mcp, counts as a message too. It works in
 * cwd unless that is home or projects itself, where nothing in particular
 * is. */
export function startIn(cwd: string, projects: string, home: string, argv: string[]): [string | null, string | null] {
  if (argv[0]?.startsWith("-") || projectDir(cwd, projects)) return [cwd, null];
  return [null, [real(home), real(projects)].includes(real(cwd)) ? null : cwd];
}

/** Creates a new project directory under projects, named for the date of
 * now, and returns it. */
export function newProject(projects: string, now: Date): string {
  mkdirSync(projects, { recursive: true });
  const pad = (n: number) => String(n).padStart(2, "0");
  return mkdtempSync(join(projects, `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-`));
}

/** Returns the instructions in PROJECT.md of the dotfiles checkout. They
 * tell agents to read what is in its work directory too, which is
 * gitignored, so it can hold private rules, and name the checkout ~/repos/kzys/dotfiles,
 * which they assume dotfiles is. */
export function instructions(dotfiles: string): string {
  return readFileSync(join(dotfiles, "PROJECT.md"), "utf8");
}

export type Command = { program: string; args: string[]; env: Record<string, string> };

/** Reports whether process pid exists. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Returns the command that starts agent in directory, passing it argv.
 * origin is the directory it was started from, outside its project, which
 * it may also work in, or null, which the agent is told. Claude is given
 * PROJECT.md of the dotfiles checkout as a file; Codex and OpenCode find
 * it as ~/project/AGENTS.md, where install.sh links it, though Codex
 * doesn't in a repository inside ~/project, such as a worktree. OpenCode
 * reads more instructions only from files, so for it origin is written to
 * one named after pid, the process that becomes the agent, under stateDir,
 * removing those of agents that have exited. Codex isn't given the
 * dotfiles checkout as an extra directory: it can read it anyway, asks
 * before writing there, and refuses to resume a session with --add-dir.
 * OpenCode isn't given origin or the dotfiles checkout as extra
 * directories; it asks before working outside its project. */
export function agentCommand(
  agent: Agent, argv: string[], directory: string, origin: string | null,
  { dotfiles, stateDir, pid }: { dotfiles: string; stateDir: string; pid: number },
): Command {
  const note = origin
    ? `This session was launched from \`${origin}\`, outside ~/project, so \`${directory}\` was made as its project's directory. `
      + `Work on what is in \`${origin}\` as Checkouts says, and keep the project's \`README.md\` in \`${directory}\`.`
    : null;
  const extra: string[] = [];
  const env: Record<string, string> = { CLAUDE_CODE_SHELL: "/bin/bash" };
  if (origin) {
    extra.push("--add-dir", origin);
    // Claude reads CLAUDE.md files of added directories only if asked.
    env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD = "1";
  }
  if (agent === "codex") {
    // --resume is the picker's common spelling; Codex uses a subcommand.
    const args = argv[0] === "--resume" ? ["resume", ...argv.slice(1)] : argv;
    return {
      program: "codex",
      // Hooks run in Codex's shared server, if it is used, and would name
      // the terminal that started that instead of the session's. As for the
      // sandbox, scratch projects may be untrusted, where Codex defaults to
      // read-only permissions and rejects additional writable roots.
      args: ["--no-daemon", "--sandbox", "workspace-write", ...extra,
             ...(note ? ["-c", `developer_instructions=${JSON.stringify(note)}`] : []), ...args],
      env: {},
    };
  }
  if (agent === "opencode") {
    // --resume is the picker's common spelling.
    const args = argv[0] === "--resume" ? ["--session", ...argv.slice(1)] : argv;
    const folder = join(stateDir, "opencode");
    mkdirSync(folder, { recursive: true });
    for (const name of readdirSync(folder)) {
      const old = /^(\d+)\.md$/.exec(name);
      if (old && !alive(Number(old[1]))) rmSync(join(folder, name), { force: true });
    }
    const files: string[] = [];
    if (note) {
      files.push(join(folder, `${pid}.md`));
      writeFileSync(files[0], `${note}\n`);
    }
    // It would ask before reading these, outside its project.
    files.push(...["work/AGENTS.md", "work/PROJECT.md"].map((name) => join(dotfiles, name)).filter((path) => existsSync(path)));
    return { program: "opencode", args, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ instructions: files }) } };
  }
  return {
    program: "claude",
    args: ["--add-dir", dotfiles, ...extra, "--append-system-prompt-file", join(dotfiles, "PROJECT.md"),
           ...(note ? ["--append-system-prompt", note] : []), ...argv],
    env,
  };
}

/** Returns text quoted for a POSIX shell. */
export const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** Returns a shell script that replaces the shell with command, in
 * directory, so that the agent is the pane's own process. */
export function launchScript(directory: string, { program, args, env }: Command): string {
  const exports = Object.entries(env).map(([k, v]) => `export ${k}=${quote(v)}\n`).join("");
  return `cd ${quote(directory)} || exit 1\n${exports}exec ${[program, ...args].map(quote).join(" ")}\n`;
}

/** Returns the directory an agent should start in with argv and whether
 * it needs a new project, creating it. See startIn. */
export function launchDirectory(cwd: string, projects: string, home: string, argv: string[], now: Date): [string, string | null] {
  const [directory, origin] = startIn(cwd, projects, home, argv);
  return [directory ?? newProject(projects, now), origin];
}

