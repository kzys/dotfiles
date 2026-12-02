// Asking GitHub, as the user gh signs in as, for the user's pull requests,
// and for Copilot's review of one.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Octokit } from "@octokit/rest";
import { day } from "../day.ts";

const QUERY = `
query($q: String!, $open: String!) {
  open: search(query: $open, type: ISSUE, first: 50) { ...pullRequests }
  search(query: $q, type: ISSUE, first: 50) { ...pullRequests }
}

fragment pullRequests on SearchResultItemConnection {
    nodes {
      ... on PullRequest {
        number title url state isDraft headRefName baseRefName reviewDecision mergedAt
        copilotReviews: reviews(first: 1, author: "copilot-pull-request-reviewer[bot]") { totalCount }
        reviewThreads(first: 100) {
          pageInfo { hasNextPage }
          nodes { isResolved comments(first: 1) { nodes { author { login } } } }
        }
        repository { nameWithOwner }
        headRepository { nameWithOwner }
        commits(last: 1) { nodes { commit { statusCheckRollup {
          state
          contexts(first: 100) { nodes {
            __typename
            ... on CheckRun { name conclusion detailsUrl }
            ... on StatusContext { context state targetUrl }
          } }
        } } } }
      }
    }
}
`;

/** Returns the GitHub search for the user's pull requests updated since
 * the date since, or only the open ones if onlyOpen, most recently
 * updated first, in any of orgs, or anywhere without orgs. */
export function searchQuery(since: Date, orgs: string[] = [], onlyOpen = false): string {
  return [
    "is:pr author:@me archived:false", ...(onlyOpen ? ["is:open"] : []), ...orgs.map((o) => `org:${o}`),
    `updated:>=${day(since)} sort:updated-desc`,
  ].join(" ");
}

/** Returns the token gh signs in to github.com with, whatever host
 * GH_HOST names: the client only asks github.com. */
async function ghToken(): Promise<string> {
  try {
    return (await promisify(execFile)("gh", ["auth", "token", "--hostname", "github.com"], { timeout: 10_000 })).stdout.trim();
  } catch (e: any) {
    throw new Error(String(e.stderr ?? "").trim() || (e.killed ? "gh took too long to give its token" : "gh has no token"));
  }
}

// How long a token read from gh is used before it is read again, so that
// signing in as someone else or with more scopes shows within minutes.
const TOKEN_TTL = 5 * 60_000;

// Octokit's logger, quiet but for warnings: callers report what fails.
const LOG = { debug: () => {}, info: () => {}, warn: console.warn, error: () => {} };

/** Returns a client of GitHub's API that signs in with what token
 * returns, gh's token by default, asking for it when it first needs it,
 * again once it has had it for a while by the clock now, and again after
 * GitHub refuses it. options go to Octokit. */
export function github(
  token: () => Promise<string> = ghToken, options: ConstructorParameters<typeof Octokit>[0] = {}, now = Date.now,
): Octokit {
  let current: Promise<string> | null = null;
  let readAt = 0;
  const octokit = new Octokit({ userAgent: "herdr-project-web", log: LOG, ...options });
  octokit.hook.before("request", async (request) => {
    if (current && now() - readAt >= TOKEN_TTL) current = null;
    if (!current) {
      readAt = now();
      current = token().catch((e) => {
        current = null;
        throw e;
      });
    }
    request.headers.authorization = `token ${await current}`;
  });
  octokit.hook.error("request", (e: any) => {
    if (e?.status === 401) current = null;
    throw e;
  });
  return octokit;
}

let shared: Octokit | null = null;

/** Returns the client of GitHub's API the server shares. */
export const sharedGitHub = (): Octokit => (shared ??= github());

/** Returns what e, an error from octokit, says went wrong. Octokit wraps
 * a timeout in an error of its own, with the timeout as its cause. */
export function failure(e: any): Error {
  if ([e?.name, e?.cause?.name].some((n) => n === "AbortError" || n === "TimeoutError")) return new Error("GitHub took too long");
  return new Error(e?.message || String(e));
}

/** Returns data, what GitHub's GraphQL API answered, if it holds every one
 * of fields, or raises: Octokit passes on a body it couldn't read or
 * parse, as one cut off or a proxy's HTML page, as no data. */
function answered(data: any, ...fields: string[]): any {
  if (typeof data !== "object" || data === null || !fields.every((f) => f in data)) throw new Error("GitHub's answer couldn't be read");
  return data;
}

/** Returns what GitHub's GraphQL API answers octokit for query with
 * variables, raising with what went wrong if it fails, as failure says. */
async function ask(octokit: Octokit, query: string, variables: Record<string, unknown>): Promise<unknown> {
  try {
    return await octokit.graphql(query, variables);
  } catch (e) {
    throw failure(e);
  }
}

/** Returns two searches for the user's pull requests updated in the last
 * days days in any of orgs, or anywhere without orgs, each most recently
 * updated first, as GitHub's GraphQL API returns them, under data: open,
 * the open ones, and search, all of them, including merged and closed
 * ones, which may push the open ones out. Those the token can't see, as in
 * an organization it isn't authorized for, are left out, with the errors
 * that say so. Raises with what went wrong otherwise, as when GitHub
 * takes longer than timeout milliseconds. */
export async function fetch(octokit: Octokit, orgs: string[] = [], days = 14, timeout = 120_000): Promise<any> {
  const since = new Date(Date.now() - days * 86400_000);
  let data: unknown;
  try {
    data = await octokit.graphql(QUERY, {
      q: searchQuery(since, orgs), open: searchQuery(since, orgs, true), request: { signal: AbortSignal.timeout(timeout) },
    });
  } catch (e: any) {
    if (e?.name === "GraphqlResponseError" && e.data && e.errors?.every((x: any) => x?.type === "FORBIDDEN")) {
      return { data: e.data, errors: e.errors };
    }
    throw failure(e);
  }
  return { data: answered(data, "open", "search") };
}

/** Asks Copilot through octokit to review the pull request at url, as gh
 * pr edit --add-reviewer @copilot does. Raises with what went wrong if it
 * fails. */
export async function requestCopilot(url: string, octokit: Octokit): Promise<void> {
  const [, owner, name, number] = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/) ?? [];
  if (!owner) throw new Error(`not a pull request on github.com: ${url}`);
  const request = { signal: AbortSignal.timeout(60_000) };
  const found = await ask(
    octokit,
    "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id } } }",
    { owner, name, number: Number(number), request },
  );
  const id = answered(found, "repository").repository?.pullRequest?.id;
  if (!id) throw new Error(`no pull request at ${url}`);
  await ask(
    octokit,
    "mutation($id: ID!) { requestReviewsByLogin(input: { pullRequestId: $id, botLogins: [\"copilot-pull-request-reviewer[bot]\"], union: true }) { clientMutationId } }",
    { id, request },
  );
}
