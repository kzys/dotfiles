// Finding the project working on each pull request:
// by a checkout on its branch, or by the notes that mention it.

import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { type NotesText, type Owner, escapeRegExp } from "../checks/owners.ts";
import { type PullRequest as Pull, byString, repoName } from "./pullrequest.ts";

/** Returns what git with args prints in directory d, trimmed, or "" if it
 * fails or takes over 10 seconds, as on a stuck mount. */
async function git(d: string, ...args: string[]): Promise<string> {
  try {
    return (await promisify(execFile)("git", ["-C", d, ...args], { timeout: 10_000 })).stdout.trim();
  } catch {
    return "";
  }
}

// A git checkout directly in a project: its branch and repo ("owner/name"
// of origin, or null).
export type Tree = { project: string; branch: string; repo: string | null };

/** Returns the git checkouts directly in the projects under root, skipping
 * hidden ones, in order of their paths. */
export async function worktrees(root: string): Promise<Tree[]> {
  const list = (d: string) => {
    try {
      return readdirSync(d).filter((n) => !n.startsWith(".")).sort(byString);
    } catch {
      return [];
    }
  };
  const dirs = list(root).flatMap((p) => list(join(root, p)).map((n) => [join(root, p), join(root, p, n)]));
  const trees: Tree[] = [];
  for (const [project, dir] of dirs) {
    if (!existsSync(join(dir, ".git"))) continue;
    const branch = await git(dir, "branch", "--show-current");
    if (branch) trees.push({ project, branch, repo: repoName(await git(dir, "remote", "get-url", "origin")) });
  }
  return trees;
}

/** Reports whether text mentions pr by its url, as owner/name#N or as
 * name#N. */
export function mentions(text: string, pr: Pull): boolean {
  const name = pr.repo.split("/")[1];
  return new RegExp(
    `${escapeRegExp(pr.url)}(?!\\d)|(?<![\\w.-])(?:${escapeRegExp(pr.repo)}|${escapeRegExp(name)})#${pr.number}(?!\\d)`,
  ).test(text);
}

/** Returns the project working on pr: the one with a worktree on pr's
 * branch, else the latest whose notes in texts
 * mention pr, preferring an agent's notes, with its role. Returns null if
 * no project is. */
export function owner(pr: Pull, trees: Tree[], texts: NotesText[]): Owner | null {
  for (const t of trees)
    if (t.branch === pr.branch && (t.repo ?? "").toLowerCase() === pr.repo.toLowerCase())
      return { project: t.project, role: null };
  let found: Owner | null = null;
  for (const [project, role, text] of texts)
    // Prefer the latest project, and an agent's notes over README.md.
    if (mentions(text, pr) && (!found || project > found.project || (project === found.project && role)))
      found = { project, role };
  return found;
}
