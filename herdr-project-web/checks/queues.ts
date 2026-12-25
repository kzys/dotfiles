// Checking a source that a headless Claude session reads through its
// claude.ai connector, such as Slack or Linear.

import type { Section } from "../state.ts";
import type { Found } from "./watched.ts";

/** Returns what checking the source titled title found, by calling check
 * for the rows if its connector is among names, the connected ones, where
 * now tells the time. It checks again intervalMs after it is done. Without
 * the connector, there is no section. If names is null, as when listing the
 * connectors failed, or the check fails, the section says so. */
export async function checkQueue(
  title: string,
  connector: string,
  names: Set<string> | null,
  check: () => Promise<unknown[]>,
  now: () => Date,
  intervalMs: number,
): Promise<Found> {
  const section = (lines: string[], rows?: unknown[]): Section => {
    const at = now();
    return {
      title, at: at.toISOString(), next: new Date(at.getTime() + intervalMs).toISOString(), lines,
      ...(rows ? { entries: rows as Section["entries"] } : {}),
    };
  };
  if (names === null)
    return { title, section: section(["Cannot list the claude.ai connectors."]) };
  if (!names.has(connector)) return { title, section: null };
  try {
    return { title, section: section([], await check()) };
  } catch (e) {
    return { title, section: section([`Cannot check ${title}: ${String(e).split("\n")[0]}`]) };
  }
}
