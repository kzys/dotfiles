// What HAL says in the page's readout.

export type Status = {
  // Whether the page hears from its server.
  connected: boolean;
  // Whether the watcher has written anything.
  running: boolean;
  // Whether the watcher has stopped writing.
  stale: boolean;
};

/** Returns what HAL says is wrong in status, or "" if nothing is. */
export function halMessage(s: Status): string {
  if (!s.connected) return "Can't reach the server. Retrying.";
  if (!s.running) return "The watcher isn't running. Start herdr-project --watch.";
  if (s.stale) return "The watcher has stopped reporting. Restart it.";
  return "";
}
