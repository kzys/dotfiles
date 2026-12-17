// Naming the Herdr app's spaces after the projects agents work on in them,
// keeping a name the user gives one afterwards.

import { join } from "node:path";
import type { AppCommand, AppSpace } from "../herdr/app.ts";
import { spaceNames } from "../herdr/app.ts";
import { projectDir } from "./launch.ts";
import { projectDirs, readmeName } from "../project/project.ts";
import { loadState, saveState } from "../statefile.ts";

export type NamerDeps = {
  // Where the names given are kept.
  stateDir: string;
  projectRoot: string;
  // Returns the Herdr app's spaces.
  spaces: () => Promise<AppSpace[]>;
  // Runs a Herdr app command.
  command: AppCommand;
  onError: (error: unknown) => void;
};

/** Names the Herdr app's spaces after the projects in projectRoot, keeping
 * what it named in stateDir. */
export class Namer {
  private deps: NamerDeps;
  private spaceNamesPath: string;
  // The names the Herdr app's spaces were last given after their
  // projects, by space, so that a name the user gives a space stays until
  // its project's name changes. Null until the first naming, which takes
  // the spaces open then as named already.
  private spaceNamesGiven: Record<string, string> | null;

  constructor(deps: NamerDeps) {
    this.deps = deps;
    this.spaceNamesPath = join(deps.stateDir, "space-names.json");
    this.spaceNamesGiven = loadState(this.spaceNamesPath) as Record<string, string> | null;
  }

  /** Returns the projects in projectRoot, each with the name its README.md
   * gives it, or null. */
  names(): [string, string | null][] {
    return projectDirs(this.deps.projectRoot).map((dir) => [dir, readmeName(dir)]);
  }

  /** Names each Herdr app space after its project once its README.md
   * names it, and again when that name changes. */
  async appSpaces() {
    const nameOf = (folder: string) => {
      const dir = projectDir(folder, this.deps.projectRoot);
      return dir && readmeName(dir);
    };
    const spaces = await this.deps.spaces();
    const first = this.spaceNamesGiven === null;
    // Only the spaces there are.
    const given: Record<string, string> = Object.fromEntries(
      Object.entries(this.spaceNamesGiven ?? {}).filter(([id]) => spaces.some((s) => s.id === id)),
    );
    for (const { id, name, rename } of spaceNames(spaces, given, nameOf)) {
      try {
        if (rename && !first) await this.deps.command("space.rename", { id, name });
        given[id] = name;
      } catch (e) {
        this.deps.onError(e);
      }
    }
    if (JSON.stringify(given) !== JSON.stringify(this.spaceNamesGiven)) saveState(this.spaceNamesPath, given);
    this.spaceNamesGiven = given;
  }
}
