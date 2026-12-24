// How to start the router (bin/herdr-router in the dotfiles) in its space.

/** The name of the router's space. Mods can't import from each other, so
 * the incoming mod has a copy to keep the same. */
export const SPACE = "Chief of Staff 👔";

const SHELLS = ["bash", "sh", "zsh"];

/** Reports whether argv is a shell waiting for commands, not one running
 * a script. A login shell's name starts with a dash. */
const isShell = ([program, ...args]) =>
  SHELLS.includes(program.split("/").pop().replace(/^-/, "")) && args.every((a) => a.startsWith("-") && !/^-[a-z]*c/.test(a));

/** Reports whether terminal t runs the router, which bin/herdr-router
 * labels. The label alone may be left over from one that was killed. */
const isRouter = (t) => t.state === "live" && t.labels?.role === "router" &&
  !!t.foreground?.argv?.some((a) => /(^|\/)(claude|herdr-router)$/.test(a));

/** Returns this computer's terminal that runs the router, or undefined. */
export const runningRouter = (terminals) => terminals.find((t) => isRouter(t) && !t.address.includes("/"));

/** Reports whether terminal t is at a shell that can take a command. */
export const atShell = (t) => t.state === "live" && !!t.foreground?.argv?.length && isShell(t.foreground.argv);

/** Returns the space made for the router on this computer, or undefined. */
const ownSpace = (spaces) => spaces.find((s) => s.named && s.name === SPACE && s.machine === null);

/** Returns the ID of the space the router runs in, which may be any, or
 * else of the one made for it, or undefined if there is neither. */
export const routerSpace = (spaces, terminals) =>
  runningRouter(terminals)?.labels["herdr.space"] ?? ownSpace(spaces)?.id;

/** Returns how to start the router, given the app's spaces and terminals:
 * {kind: "space"}, to make its space; {kind: "shell", address}, to run it
 * in the shell its space was left with, as after a reboot; or null, when
 * the router runs anywhere or its space runs something else. */
export function routerStart(spaces, terminals) {
  if (terminals.some(isRouter)) return null;
  const space = ownSpace(spaces);
  if (!space) return { kind: "space" };
  const live = terminals.filter((t) => t.state === "live" && t.labels?.["herdr.space"] === space.id);
  if (!live.length || !live.every(atShell)) return null;
  return { kind: "shell", address: live[0].address };
}
