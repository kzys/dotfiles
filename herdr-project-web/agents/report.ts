// What agents report as they run, and what they are told.

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { projectDir } from "./launch.ts";

type Data = Record<string, any>;

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const string = (value: unknown) => (typeof value === "string" ? value : null);

/** Returns the used percentage of the context window, floored, or null if
 * data doesn't say. */
export function percent(data: Data): number | null {
  const window = data?.context_window;
  const used = window?.used_percentage;
  if (used !== undefined && used !== null) return number(used) === null ? null : Math.floor(used);
  const usage = window?.current_usage;
  const size = number(window?.context_window_size) ?? 0;
  if (typeof usage !== "object" || usage === null || size <= 0) return null;
  const tokens = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]
    .reduce((sum, key) => sum + (number(usage[key]) ?? 0), 0);
  return Math.floor((tokens * 100) / size);
}

/** Returns tokens abbreviated, like 200k or 1M. */
const size = (tokens: number) => (tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${Math.floor(tokens / 1000)}k`);

/** Returns the status line for data. A part whose fields are missing or
 * malformed is left out. now is the time in seconds, and clock formats a
 * time as HH:MM. */
export function statusLine(data: Data, pct: number, now: number, clock: (t: number) => string): string {
  const window = number(data?.context_window?.context_window_size);
  const parts = [window !== null ? `${pct}% of ${size(window)} ctx` : `${pct}% ctx`];
  const model = string(data?.model?.display_name);
  if (model !== null) {
    const effort = string(data?.effort?.level);
    parts.push(model + (effort !== null ? ` (${effort})` : ""));
  }
  const cache = data?.prompt_cache;
  if (typeof cache === "object" && cache !== null) {
    const expires = number(cache.expires_at);
    if (cache.warm !== true) parts.push("cache cold");
    else if (expires !== null) parts.push(`cache ${Math.floor((expires - now) / 60)}m`);
  }
  const five = data?.rate_limits?.five_hour;
  const used = number(five?.used_percentage);
  const resets = number(five?.resets_at);
  if (used !== null && resets !== null) parts.push(`5h ${Math.floor(used)}% (${clock(resets)})`);
  const seven = number(data?.rate_limits?.seven_day?.used_percentage);
  if (seven !== null) parts.push(`7d ${Math.floor(seven)}%`);
  return parts.join(" · ");
}

/** Returns the file that leaves the context window usage in the project
 * for the picker, and its contents, or null if the session isn't in a
 * project directory under projects. */
export function usageFile(data: Data, projects: string): [string, string] | null {
  const session = data?.session_id;
  const project = string(data?.workspace?.project_dir || null) ?? string(data?.cwd);
  if (!session || !project || !existsSync(project) || !statSync(project).isDirectory()) return null;
  if (projectDir(project, projects) === null) return null;
  const window = data?.context_window;
  return [join(project, `claude-${session}.json`), JSON.stringify({
    used_percentage: window?.used_percentage ?? null, context_window_size: window?.context_window_size ?? null,
  })];
}

/** Returns the working directory of the session in data. */
export const sessionCwd = (data: Data) => string(data?.workspace?.current_dir || null) ?? string(data?.cwd) ?? "";

/** Returns what to add to the context of a session resuming in the project
 * directory dir, with text being its instructions: one resumed without
 * herdr-project, as when Herdr restores it, has no other copy. */
export const resumedText = (dir: string, text: string) => `This session resumed; its project's directory is \`${dir}\`. `
  + "These instructions replace any earlier copy of them. Check the time with `date` again, "
  + `and skip the other steps you already did.\n\n${text}`;
