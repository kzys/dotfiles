// Checking the user's pull requests, and finding which project works on
// each.

import { type NotesText, type Owner, notesTexts, projectNameIn } from "../checks/owners.ts";
import { loadState, saveState } from "../statefile.ts";
import { fetch, sharedGitHub } from "./api.ts";
import { type Tree, owner, worktrees } from "./match.ts";
import { type PullRequest as Pull, pullBases, pullRequests } from "./pullrequest.ts";

// What a check of the pull requests reads: what GitHub returned, the
// projects' checkouts and notes, and the URLs of the pull requests open at
// the last check.
export type Snapshot = { prs: Pull[]; trees: Tree[]; texts: NotesText[]; open: string[] };

// What a check of the pull requests found: every pull request found, the
// projects of the pull requests by url, the names of those projects by
// directory, the URLs of the open pull requests, including those the search
// no longer finds, and their bases.
export type PullCheck = {
  pulls: Pull[]; owners: Record<string, Owner | null>; names: Record<string, string>;
  urls: string[]; bases: Record<string, string>;
};

/** Reads what a check of the pull requests in orgs, or all without orgs,
 * needs: what fetchPrs finds, the projects under root and the state in
 * path. */
export async function gather(
  root: string, path: string, orgs: string[] = [],
  fetchPrs: (orgs: string[]) => Promise<any> = (o) => fetch(sharedGitHub(), o),
): Promise<Snapshot> {
  const loaded = loadState(path);
  const prs = pullRequests(await fetchPrs(orgs));
  return { prs, trees: await worktrees(root), texts: notesTexts(root), open: Array.isArray(loaded) ? loaded : [] };
}

/** Returns what a check that read snapshot found. */
export function look({ prs, trees, texts, open }: Snapshot): PullCheck {
  const owners = Object.fromEntries(prs.map((pr) => [pr.url, owner(pr, trees, texts)]));
  const names = Object.fromEntries(Object.values(owners).flatMap((o) => (o ? [[o.project, projectNameIn(o.project, texts)]] : [])));
  const done = new Set(prs.filter((pr) => pr.state !== "OPEN").map((pr) => pr.url));
  const urls = [...new Set([...open, ...prs.map((pr) => pr.url)])].filter((url) => !done.has(url));
  return { pulls: prs, owners, names, urls, bases: pullBases(prs) };
}

/** Checks the pull requests once, as gather reads them and look finds,
 * saving the URLs of the open ones in path. */
export async function poll(
  root: string, path: string, orgs: string[] = [],
  fetchPrs: (orgs: string[]) => Promise<any> = (o) => fetch(sharedGitHub(), o),
): Promise<PullCheck> {
  const found = look(await gather(root, path, orgs, fetchPrs));
  saveState(path, found.urls);
  return found;
}
