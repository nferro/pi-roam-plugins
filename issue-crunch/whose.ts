// Whose a folder on a machine is, asked of git there each time. What the store says is only what the plugin set out to do:
// a connection may have dropped before git ran, and a person may have put something of their own there since. Git answers
// with the paths as they really are, so links and `/private` fool nobody. Reads only.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Commands, Ran } from "./machine.ts";

/** Runs git with `args` in `cwd`. */
export type Git = (args: readonly string[], cwd: string, asks?: "asks") => Promise<Ran>;

/** A clone: the top folder of its files, and the git folder that all its worktrees share. */
export type CloneAt = { readonly top: string; readonly common: string };

/** The clone that `folder` is in; what git said when there is none. */
export async function cloneAt(git: Git, folder: string): Promise<CloneAt | Ran> {
	const ran = await git(["rev-parse", ABSOLUTE, "--git-common-dir"], folder, "asks");
	if (ran.code !== 0) return ran;
	const [common = ""] = ran.said.split("\n");
	// There is no top inside a git folder.
	const top = await git(["rev-parse", ABSOLUTE, "--show-toplevel"], folder, "asks");
	return { common, top: top.code === 0 ? (top.said.split("\n")[0] ?? "") : common };
}

/** Whether git found no repository, by what it said. */
export function isOutside({ said }: Ran): boolean {
	return /not a git repository/i.test(said);
}

/**
 * Where worktree `worktree` would come to be: `inside` the clone or another worktree of it, whatever links lead there, or
 * `outside`. What git said when it can't tell; `"file"`: a file is in the way.
 */
export async function placeOf(
	git: Git,
	commands: Commands,
	worktree: string,
	clone: CloneAt,
	context: Context,
): Promise<"inside" | "outside" | "file" | Ran> {
	// The nearest folder that is there: git makes the others.
	let folder = parentOf(worktree);
	let found = await commands.look(folder, context);
	while (found === "nothing" && folder !== "/") {
		folder = parentOf(folder);
		found = await commands.look(folder, context);
	}
	if (found === "file") return "file";
	const around = await cloneAt(git, folder);
	if ("code" in around) return isOutside(around) ? "outside" : around;
	// Another repository in the clone is in the clone.
	const within = [around.top, around.common].some((path) => path === clone.top || path.startsWith(`${clone.top}/`));
	return around.common === clone.common || within ? "inside" : "outside";
}

/**
 * What is at a run's worktree path. `taken`: something else, `found` in words. `ours`: its worktree on its branch, whole.
 * `cut`: that, but a git was killed in it; `admin`: git's own folder for it. `index`: whether git ever finished filling it.
 */
export type Whose =
	| { readonly kind: "nothing" }
	| { readonly kind: "taken"; readonly found: string }
	| { readonly kind: "ours" }
	| { readonly kind: "cut"; readonly admin: string; readonly index: boolean; readonly lock: boolean };

/** What is `found` in a folder that git calls no worktree and no repository. */
export const NO_WORKTREE = "a folder that is no worktree";

/** Whose the folder `worktree` is, to a run on `branch` from `clone`. */
export async function whoseIs(
	git: Git,
	commands: Commands,
	{ worktree, branch }: { readonly worktree: string; readonly branch: string },
	clone: CloneAt,
	context: Context,
): Promise<Whose> {
	const taken = (found: string): Whose => ({ kind: "taken", found });
	const found = await commands.look(worktree, context);
	if (found === "nothing") return { kind: "nothing" };
	if (found !== "folder") return taken(`a ${found}`);
	const ran = await git(["rev-parse", ABSOLUTE, "--git-common-dir", "--git-dir", "--show-prefix"], worktree, "asks");
	if (ran.code !== 0) return taken(isOutside(ran) ? NO_WORKTREE : ran.said.trim());
	const [common, admin = "", prefix] = ran.said.split("\n");
	if (prefix !== "") return taken("a folder inside a repository");
	if (common !== clone.common) return taken("another repository");
	if (admin === common) return taken("the clone itself");
	const head = await git(["symbolic-ref", "--quiet", "HEAD"], worktree, "asks");
	if (head.code !== 0) return taken("a worktree on no branch");
	const on = head.said.trim();
	if (on !== `refs/heads/${branch}`) return taken(`a worktree on ${on}`);
	const index = (await commands.look(`${admin}/index`, context)) !== "nothing";
	const lock = (await commands.look(`${admin}/index.lock`, context)) !== "nothing";
	return index && !lock ? { kind: "ours" } : { kind: "cut", admin, index, lock };
}

/** Paths in full, with every link in them followed. */
export const ABSOLUTE = "--path-format=absolute";

function parentOf(path: string): string {
	return path.slice(0, path.lastIndexOf("/")) || "/";
}
