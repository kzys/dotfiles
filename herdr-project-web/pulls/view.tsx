// The page's board of the user's pull requests.

import { useState } from "preact/hooks";
import { type Card, STAGES, type Stage, byLane, canAskCopilot, recent, sortByOrg, tooMany } from "./board.ts";
import { projectHref } from "../pages.ts";
import type { State } from "../state.ts";
import { matches } from "../ui.tsx";

const COPILOT: Record<Card["copilot"], string> = {
  none: "Copilot not reviewed",
  requested: "Copilot review requested",
  unresolved: "Copilot threads open",
  passed: "Copilot passed",
};

const STAGE_TITLES = new Map<Stage, string>(STAGES);

/** Returns what card says of Copilot's review. */
function copilotNote(card: Card): string {
  if (card.copilot !== "none" || !card.copilotAsk) return COPILOT[card.copilot];
  return card.copilotAsk === "requested" ? COPILOT.requested : `Copilot request failed: ${card.copilotAsk}`;
}

/** Returns the button that asks Copilot to review card, if the user can. */
function CopilotButton({ card }: { card: Card }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!canAskCopilot(card)) return null;
  const ask = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/pulls/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: card.url }),
      });
      if (!res.ok) setError(`failed (${res.status})`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" class="board-review" disabled={busy} onClick={ask}>
        {busy ? "Asking Copilot…" : "Ask Copilot"}
      </button>
      {error && <span class="pr-failed">{error}</span>}
    </>
  );
}

/** Returns the style that gives an element an org's color, of hue: in HSV,
 * a saturation of 25% and a value of 96%. */
const orgStyle = (hue: number | null) => (hue === null ? undefined : { "--org": `hwb(${hue} 72% 4%)` });

function BoardCard({ card }: { card: Card }) {
  const failing = card.checks === "FAILURE" || card.checks === "ERROR";
  const open = card.stage !== "merged";
  return (
    <li class="board-card" style={orgStyle(card.orgHue)} title={card.org}>
      <a class="pr-title" href={card.url} target="_blank" rel="noreferrer">
        {card.title}
      </a>
      <div class="pr-meta">
        <span class="pr-label">{card.label}</span>
        {card.project && card.projectDir && (
          <a class="workspace" href={projectHref(card.projectDir)}>
            {card.project}
          </a>
        )}
      </div>
      {open && (
        <div class="pr-meta">
          {failing && <span class="badge badge-bad">checks failing</span>}
          <span>{copilotNote(card)}</span>
          <CopilotButton card={card} />
        </div>
      )}
    </li>
  );
}

/** Returns the orgs of cards, each by its color, in the order of cards. */
function OrgLegend({ cards }: { cards: Card[] }) {
  const orgs = new Map(cards.map((c) => [c.org, c.orgHue]));
  return (
    <ul class="board-orgs">
      {[...orgs].map(([org, hue]) => (
        <li key={org} style={orgStyle(hue)}>
          {org}
        </li>
      ))}
    </ul>
  );
}

/** Returns the board of the user's pull requests in state matching
 * query, as of now, a column for each lane, its cards grouped by
 * stage and sorted by org. */
export function BoardView({ state, query, now }: { state: State; query: string; now: number }) {
  if (!state.board) {
    return <p class="empty">The board needs the watcher. Run <code>herdr-project --watch</code>.</p>;
  }
  const cards = sortByOrg(
    state.board.filter((c) => recent(c, now) && matches(query, c.org, c.title, c.label, c.project)),
  );
  return (
    <main class="board">
      {cards.length ? <OrgLegend cards={cards} /> : <p class="empty">No pull requests.</p>}
      {cards.length > 0 && byLane(cards).map(({ title, groups }) => {
        const here = groups.flatMap((g) => g.cards);
        return (
          <section key={title} class="column board-column">
            <h2 class={tooMany(here) ? "board-many" : undefined}>
              {title} <span class="count">{here.length || ""}</span>
            </h2>
            {groups.map((g) => (
              <section key={g.stage} class="board-stage">
                <h3>{STAGE_TITLES.get(g.stage)}</h3>
                {g.cards.length ? (
                  <ul>
                    {g.cards.map((c) => (
                      <BoardCard key={c.url} card={c} />
                    ))}
                  </ul>
                ) : (
                  <p class="empty">None.</p>
                )}
              </section>
            ))}
          </section>
        );
      })}
    </main>
  );
}
