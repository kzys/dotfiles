// Labels for agents, for the server and the page alike.

/** Returns the label of each of agents, in order: its name, followed by
 * its pane id where another agent has the same name, so that no two
 * labels are alike. */
export function distinctLabels(agents: { id: string; name: string }[]): string[] {
  const seen = new Map<string, number>();
  for (const a of agents) seen.set(a.name, (seen.get(a.name) ?? 0) + 1);
  return agents.map((a) => (seen.get(a.name)! > 1 ? `${a.name} (${a.id})` : a.name));
}
