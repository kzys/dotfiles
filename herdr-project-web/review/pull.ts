// Turning the page's review comments into a draft review of the pull request
// a worktree's branch is in, which the user submits on GitHub.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Octokit, RestEndpointMethodTypes } from "@octokit/rest";
import { type FileDiff, filePath, parseDiff } from "../diff/diff.ts";
import { failure } from "../github/api.ts";
import { repoName } from "../github/pullrequest.ts";
import type { Comment } from "./review.ts";

type CreateReview = RestEndpointMethodTypes["pulls"]["createReview"]["parameters"];

// A comment GitHub shows on lines of the pull request's diff: on line, or
// on start_line to line.
export type LineComment = NonNullable<CreateReview["comments"]>[number];

export type Draft = { body: string; comments: LineComment[] };

const SIDES = { old: "LEFT", new: "RIGHT" } as const;

/** Returns comments as a draft review of the pull request whose diff is
 * files: each on lines that diff shows as the comment saw them goes on
 * those lines, and the others, which GitHub would refuse there, are quoted
 * in the review's body. Lines can differ from the page's, as when the page
 * compares with another base or shows more context. */
export function draftOf(comments: Comment[], files: FileDiff[]): Draft {
  const shown = new Map<string, string>();
  for (const file of files) {
    for (const hunk of file.hunks) {
      for (const l of hunk.lines) {
        if (l.kind === "note") continue;
        if (l.old !== null && l.kind !== "add") shown.set(`${filePath(file)}:old:${l.old}`, l.text);
        if (l.new !== null && l.kind !== "del") shown.set(`${filePath(file)}:new:${l.new}`, l.text);
      }
    }
  }
  const draft: Draft = { body: "", comments: [] };
  const quoted: string[] = [];
  for (const c of comments) {
    const lines = c.code.split("\n");
    const body = c.body.trim();
    if (lines.every((text, i) => shown.get(`${c.path}:${c.side}:${c.line + i}`) === text)) {
      const side = SIDES[c.side];
      const end = c.line + lines.length - 1;
      draft.comments.push(end > c.line ? { path: c.path, side, line: end, start_line: c.line, start_side: side, body } : { path: c.path, side, line: c.line, body });
    } else {
      const to = lines.length > 1 ? `-${c.line + lines.length - 1}` : "";
      const removed = c.side === "old" ? " (removed line)" : "";
      quoted.push(`\`${c.path}:${c.line}${to}\`${removed}\n${lines.map((l) => `> ${l}`).join("\n")}\n\n${body}`);
    }
  }
  draft.body = quoted.join("\n\n");
  return draft;
}

// The open pull request of a branch, and a pull request by its number, as
// GitHub's GraphQL API names them.
const BY_REF = `
query($owner: String!, $name: String!, $ref: String!) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $ref) { associatedPullRequests(states: OPEN, first: 1) { nodes { url baseRefOid headRefOid } } }
  }
}`;
const BY_NUMBER = `
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { url baseRefOid headRefOid state } }
}`;

/** Returns what git with args prints in dir, trimmed, or "" if it fails. */
async function git(dir: string, ...args: string[]): Promise<string> {
  try {
    return (await promisify(execFile)("git", ["-C", dir, ...args], { timeout: 10_000 })).stdout.trim();
  } catch {
    return "";
  }
}

/** Returns the open pull request of the branch checked out in dir, by
 * the branch it pulls from, or its own name on origin if none, asking
 * GitHub through octokit. A branch gh pr checkout made may pull from the
 * pull request itself, refs/pull/N/head. Raises with what went wrong if
 * it can't. */
async function pullOf(dir: string, octokit: Octokit, request: object): Promise<{ url: string; baseRefOid: string; headRefOid: string }> {
  const branch = await git(dir, "branch", "--show-current");
  if (!branch) throw new Error("not on a branch");
  const remote = (await git(dir, "config", `branch.${branch}.remote`)) || "origin";
  const ref = (await git(dir, "config", `branch.${branch}.merge`)) || `refs/heads/${branch}`;
  // A remote is a name, or a url, as gh pr checkout may set.
  const url = remote.includes("/") ? remote : await git(dir, "remote", "get-url", remote);
  const [owner, name] = repoName(url)?.split("/") ?? [];
  if (!owner) throw new Error(`${remote} is not on github.com: ${url}`);
  const number = ref.match(/^refs\/pull\/(\d+)\/head$/)?.[1];
  let pull: any;
  try {
    if (number) {
      const data: any = await octokit.graphql(BY_NUMBER, { owner, name, number: Number(number), request });
      pull = data?.repository?.pullRequest?.state === "OPEN" ? data.repository.pullRequest : null;
    } else {
      const data: any = await octokit.graphql(BY_REF, { owner, name, ref, request });
      pull = data?.repository?.ref?.associatedPullRequests?.nodes?.[0];
    }
  } catch (e) {
    throw failure(e);
  }
  if (!pull) throw new Error(`no open pull request for ${owner}/${name}:${ref.replace(/^refs\/heads\//, "")}`);
  return { url: pull.url, baseRefOid: pull.baseRefOid, headRefOid: pull.headRefOid };
}

export type Drafted = { url: string; inline: number; quoted: number };

/** Adds comments as a draft review, seen by the user alone until they
 * submit it, to the pull request of the branch checked out in dir, asking
 * GitHub through octokit. Raises with what went wrong if it fails, as
 * when the branch has no pull request or the user has a draft there
 * already. */
export async function draftReview(dir: string, comments: Comment[], octokit: Octokit): Promise<Drafted> {
  const request = { signal: AbortSignal.timeout(60_000) };
  const pull = await pullOf(dir, octokit, request);
  const [, owner, repo, number] = String(pull.url).match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/) ?? [];
  if (!owner) throw new Error(`not a pull request on github.com: ${pull.url}`);
  try {
    // The pull request's diff as of the commit the review is of, even if
    // someone pushes meanwhile.
    const { data: diff } = await octokit.rest.repos.compareCommitsWithBasehead({
      owner, repo, basehead: `${pull.baseRefOid}...${pull.headRefOid}`, mediaType: { format: "diff" }, request,
    });
    const draft = draftOf(comments, parseDiff(String(diff)));
    // Without an event, GitHub keeps the review pending.
    const { data: review } = await octokit.rest.pulls.createReview({
      owner, repo, pull_number: Number(number), commit_id: pull.headRefOid,
      ...(draft.body ? { body: draft.body } : {}), comments: draft.comments, request,
    });
    return { url: review.html_url, inline: draft.comments.length, quoted: comments.length - draft.comments.length };
  } catch (e) {
    throw failure(e);
  }
}
