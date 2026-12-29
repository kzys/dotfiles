// Asking GitHub, as the user gh signs in as, for the user's pull requests,
// and for Copilot's review of one.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Octokit } from "@octokit/rest";
import { day } from "../day.ts";

// GitHub times out on 50 pull requests at once, with all this asks of each,
// so they are read a page at a time.
const PAGE = 20;
// How many pull requests each search reads at most.
const LIMIT = 50;

const QUERY = `
query($q: String!, $first: Int!, $after: String) {
  search(query: $q, type: ISSUE, first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number title url state isDraft headRefName baseRefName reviewDecision mergedAt
        copilotReviews: reviews(first: 1, author: "copilot-pull-request-reviewer[bot]") { totalCount }
        reviewRequests(first: 100) { nodes { requestedReviewer { ... on Bot { login } } } }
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

/** Returns up to LIMIT of the pull requests search q finds through
 * octokit, PAGE at a time, as GitHub's GraphQL API returns a search,
 * with the errors for those the token can't see, as in an organization it
 * isn't authorized for, which are left out. A page that fails after the
 * first ends the search with what it has read, and the failure among its
 * errors. Pages are read by cursor, not from one snapshot, so a pull
 * request updated meanwhile, which moves to the top, may be missed until
 * the next search. Raises with what went wrong otherwise, or once signal
 * aborts before the first page. */
async function search(octokit: Octokit, q: string, signal: AbortSignal): Promise<{ nodes: unknown[]; errors: unknown[] }> {
  const nodes: unknown[] = [];
  const errors: unknown[] = [];
  let after: string | null = null;
  while (nodes.length < LIMIT) {
    let data: any;
    try {
      data = await octokit.graphql(QUERY, { q, first: Math.min(PAGE, LIMIT - nodes.length), after, request: { signal } });
    } catch (e: any) {
      if (!(e?.name === "GraphqlResponseError" && e.data && e.errors?.every((x: any) => x?.type === "FORBIDDEN"))) {
        if (after === null) throw failure(e);
        errors.push({ message: failure(e).message });
        break;
      }
      data = e.data;
      errors.push(...e.errors);
    }
    const found = answered(data, "search").search;
    nodes.push(...(found?.nodes ?? []));
    if (!found?.pageInfo?.hasNextPage || !found.pageInfo.endCursor) break;
    after = found.pageInfo.endCursor;
  }
  return { nodes, errors };
}

/** Returns two searches for the user's pull requests updated in the last
 * days days in any of orgs, or anywhere without orgs, each most recently
 * updated first, as GitHub's GraphQL API returns them, under data: open,
 * the open ones, and search, all of them, including merged and closed
 * ones, which may push the open ones out. Those the token can't see, as in
 * an organization it isn't authorized for, are left out, with the errors
 * that say so, each once, however many pages repeat it; so are any after
 * a later page fails, as search says. Raises with what went wrong
 * otherwise, as when GitHub takes longer than timeout milliseconds in
 * all, and then stops the other search. */
export async function fetch(octokit: Octokit, orgs: string[] = [], days = 14, timeout = 120_000): Promise<any> {
  const since = new Date(Date.now() - days * 86400_000);
  const failed = new AbortController();
  const signal = AbortSignal.any([AbortSignal.timeout(timeout), failed.signal]);
  const searching = (q: string) => search(octokit, q, signal).catch((e) => {
    failed.abort(e);
    throw e;
  });
  const [open, all] = await Promise.all([searching(searchQuery(since, orgs, true)), searching(searchQuery(since, orgs))]);
  const errors = [...new Map([...open.errors, ...all.errors].map((e) => [JSON.stringify(e), e])).values()];
  return { data: { open: { nodes: open.nodes }, search: { nodes: all.nodes } }, ...(errors.length ? { errors } : {}) };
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
