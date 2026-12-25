// Pieces of text the page shows.

/** Returns text in parts, each with the URL it links to, if any: the
 * URLs in it, and the pull request labels in links. */
export function linkParts(text: string, links: Record<string, string>): [string, string?][] {
  return text
    .split(/(https?:\/\/[^\s)]+|[\w.-]+\/[\w.-]+#\d+|[\w.-]+#\d+)/g)
    .filter((p) => p)
    .map((p) => {
      if (/^https?:\/\//.test(p)) return [p, p];
      return Object.hasOwn(links, p) ? [p, links[p]] : [p];
    });
}

/** Returns keys, made unique by numbering the repeats of each. */
export function uniqueKeys(keys: string[]): string[] {
  const count = new Map<string, number>();
  return keys.map((k) => {
    const n = count.get(k) ?? 0;
    count.set(k, n + 1);
    return n ? `${k}#${n}` : k;
  });
}
