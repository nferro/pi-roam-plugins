// The names a run works under: its branch, the branch it builds on, its worktree's folder. GitHub's text reaches a command
// and an agent's brief only through here. Pure.
import type { Snapshot } from "./contract.ts";

/** The longest name a branch gets from its issue's title. */
const NAME_MAX = 40;

/** The branch issue `issue` is built on: its number, and of its title only what is `a-z0-9-`. */
export function branchOf(issue: number, title: string): string {
	const name = title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-/, "")
		.slice(0, NAME_MAX)
		.replace(/-$/, "");
	return name === "" ? `crunch/${issue}` : `crunch/${issue}-${name}`;
}

/** How many names a branch may take, the plain one first. */
const NAMES_MAX = 9;

/** What branch `branch` is called instead, one after another, when that name is taken: earlier work on the issue may have it. */
export function otherNames(branch: string): string[] {
	return Array.from({ length: NAMES_MAX - 1 }, (_, at) => `${branch}-${at + 2}`);
}

/**
 * The branch issue `issue` starts from: the default one, or, for an issue of an epic whose other issues were merged into one
 * branch that isn't in the default one yet, that branch.
 */
export function baseOf({ defaultBranch, issues, landed }: Snapshot, issue: number): string {
	const parents = new Map(issues.map(({ number, parent }) => [number, parent]));
	const epic = parents.get(issue);
	if (epic === undefined) return defaultBranch;
	const branches = new Set(
		landed
			.filter((one) => one.issue !== issue && !one.inDefault && parents.get(one.issue) === epic)
			.map(({ branch }) => branch),
	);
	const [only] = branches;
	return branches.size === 1 && only !== undefined ? only : defaultBranch;
}

/**
 * Whether branch `name`, as GitHub gives it, may be handed to `git` and written in a brief. Git allows quotes, backticks and
 * dollar signs in a name; a branch that has any is left alone.
 */
export function isPlainBranch(name: string): boolean {
	return /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(name) && !name.includes("..") && !name.includes("//");
}

/**
 * What is wrong with `worktrees` as the folder for the worktrees of the clone at `repository`: a character or a part of the
 * path that git or a person would misread, or a place `inside` the clone, where every worktree is a change to it.
 * `undefined`: nothing, by the paths alone; where links lead is asked on the machine (`whose.ts`).
 */
export function worktreesLack(repository: string, worktrees: string): "path" | "inside" | undefined {
	const parts = (path: string) => path.split("/").filter((part) => part !== "");
	const [inner, outer] = [parts(worktrees), parts(repository)];
	if (/[:\r\n]/.test(worktrees) || [...inner, ...outer].some((part) => part === "." || part === "..")) return "path";
	return outer.every((part, at) => inner[at] === part) ? "inside" : undefined;
}

/** The worktree of issue `issue` in the folder `worktrees`. */
export function worktreeOf(worktrees: string, issue: number): string {
	return `${worktrees.replace(/\/+$/, "")}/${issue}`;
}
