// The board of the user's pull requests, each at the stage of how far it
// has come, in the lane that has that stage.

import type { CopilotReview, PullRequest as Pull } from "../github/pullrequest.ts";
import type { Owner } from "../checks/owners.ts";

// The stages, in order, each with its title.
export const STAGES = [
  ["draft", "Draft"],
  ["computers", "Waiting for computers"],
  ["approval", "Waiting for approval"],
  ["approved", "Waiting for merge"],
  ["merged", "Merged"],
] as const;

export type Stage = (typeof STAGES)[number][0];

// The board's columns, in order, each with its title and its stages.
export const LANES: readonly (readonly [string, readonly Stage[]])[] = [
  ["Prep", ["draft", "computers"]],
  ["Review", ["approval"]],
  ["Finish", ["approved", "merged"]],
];

// The stages whose pull requests wait for the user.
export const MINE: readonly Stage[] = ["draft", "approved"];

// More cards than this at a stage of MINE are too many to leave waiting.
export const MINE_MAX = 5;

// The number of each org's color, no two the same, as orgHue takes it.
export type OrgColors = Record<string, number>;

/** Returns the hue of color n, in degrees. Each next one is a golden
 * ratio's step on, which spreads them out however many there are. Those
 * around red are left out, as it is kept for what failed. */
export function orgHue(n: number): number {
  const [from, to] = [25, 335];
  return Math.round(from + ((n * 0.618034) % 1) * (to - from));
}

const orgOf = (pr: Pull) => pr.repo.split("/")[0];

// How long a merged pull request stays on the board.
export const MERGED_MS = 86400_000;

// A pull request as the board shows it.
export type Card = {
  url: string;
  // The GitHub user or organization that owns its repository.
  org: string;
  // The hue of the org's color, or null if it has none yet.
  orgHue: number | null;
  label: string;
  title: string;
  stage: Stage;
  checks: string | null;
  copilot: CopilotReview;
  // What came of asking Copilot to review it, as askCopilot keeps it, or
  // null if it wasn't asked.
  copilotAsk: string | null;
  // The name and directory of its project, or null.
  project: string | null;
  projectDir: string | null;
  // When it merged, in ISO 8601, or null if it hasn't.
  mergedAt: string | null;
};

/** Returns the stage of pr. Computers are waited for while its checks run
 * or fail, and while Copilot, if it was ever asked, hasn't reviewed it or
 * has threads open. Without checks, it has none to wait for. */
export function stage(pr: Pull): Stage {
  if (pr.state === "MERGED") return "merged";
  if (pr.draft) return "draft";
  if (pr.checks !== null && pr.checks !== "SUCCESS") return "computers";
  if (pr.copilot === "requested" || pr.copilot === "unresolved") return "computers";
  return pr.review === "APPROVED" ? "approved" : "approval";
}

/** Returns the cards of prs for the board: the open ones and the merged
 * ones, with their projects from owners (by url),
 * named by name, with what came of asking Copilot from asks and their
 * orgs' colors from colors. */
export function cards(
  prs: Pull[], owners: Record<string, Owner | null>, name: (dir: string) => string, asks: CopilotAsks = {},
  colors: OrgColors = {},
): Card[] {
  const shown = (pr: Pull) => pr.state === "OPEN" || (pr.state === "MERGED" && !!pr.mergedAt);
  return prs.filter(shown).map((pr) => {
    const color = colors[orgOf(pr)];
    const dir = owners[pr.url]?.project ?? null;
    return {
      url: pr.url,
      org: orgOf(pr),
      orgHue: color === undefined ? null : orgHue(color),
      label: `${pr.repo.split("/")[1]}#${pr.number}`,
      title: pr.title,
      stage: stage(pr),
      checks: pr.checks,
      copilot: pr.copilot,
      copilotAsk: asks[pr.url] ?? null,
      project: dir ? name(dir) : null,
      projectDir: dir,
      mergedAt: pr.state === "MERGED" ? pr.mergedAt : null,
    };
  });
}

/** Reports whether the board shows card at now, in milliseconds since the
 * epoch: while it is open, and for MERGED_MS after it merged. */
export function recent(card: Card, now: number): boolean {
  return card.mergedAt === null || now - Date.parse(card.mergedAt) < MERGED_MS;
}

/** Returns cards sorted by org, in alphabetical order, the cards of each
 * in the order cards has them. */
export function sortByOrg(cards: Card[]): Card[] {
  return [...cards].sort((a, b) => a.org.localeCompare(b.org));
}

/** Returns the cards of each lane, in a group for each of its stages, in
 * order, the cards of each in the order cards has them. */
export function byLane(cards: Card[]): { title: string; groups: { stage: Stage; cards: Card[] }[] }[] {
  return LANES.map(([title, stages]) => ({
    title, groups: stages.map((stage) => ({ stage, cards: cards.filter((c) => c.stage === stage) })),
  }));
}

/** Reports whether more than MINE_MAX of cards are at one stage of MINE. */
export function tooMany(cards: Card[]): boolean {
  return MINE.some((s) => cards.filter((c) => c.stage === s).length > MINE_MAX);
}

/** Returns colors with one for each org of prs too, the first ones no
 * other org has. */
export function withOrgColors(colors: OrgColors, prs: Pull[]): OrgColors {
  const next = { ...colors };
  const taken = new Set(Object.values(colors));
  let n = 0;
  for (const org of [...new Set(prs.map(orgOf))].sort((a, b) => a.localeCompare(b))) {
    if (Object.hasOwn(next, org)) continue;
    while (taken.has(n)) n++;
    taken.add(n);
    next[org] = n;
  }
  return next;
}

// What came of asking Copilot to review each pull request, by url:
// "requested", or why the request failed.
export type CopilotAsks = Record<string, string>;

/** Returns whether prs has the pull request at url, of a request, open. */
export function isOpen(prs: Pull[], url: unknown): boolean {
  return prs.some((p) => p.url === url && p.state === "OPEN");
}

/** Returns asks without those of pull requests not in open, the URLs of
 * the open ones. */
export function stillAsked(asks: CopilotAsks, open: string[]): CopilotAsks {
  const urls = new Set(open);
  return Object.fromEntries(Object.entries(asks).filter(([url]) => urls.has(url)));
}

/** Returns whether the user can ask Copilot to review card: while it is
 * open, until Copilot passes it, so also while its threads are open, to
 * ask again once they are addressed. */
export function canAskCopilot(card: Card): boolean {
  return card.stage !== "merged" && (card.copilot === "none" || card.copilot === "unresolved");
}

/** Asks Copilot through request to review the pull request at url, and
 * returns asks with what came of it: "requested", or why it failed. */
export async function askCopilot(
  url: string, asks: CopilotAsks, request: (url: string) => Promise<unknown>,
): Promise<CopilotAsks> {
  try {
    await request(url);
    return { ...asks, [url]: "requested" };
  } catch (e) {
    return { ...asks, [url]: String((e as Error)?.message ?? e).split("\n")[0] };
  }
}
