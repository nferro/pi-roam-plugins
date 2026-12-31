// Git in a clone on a machine, for the worktrees of runs, their clean-up and reviews: how it is started, and the one fetch there
// is. That brings what GitHub has and changes nothing of a person's.
import { type Context, sleep } from "@earendil-works/pi-roam/v1";
import type { CommandOptions, Commands, Ran } from "./machine.ts";
import type { Turns } from "./turns.ts";
import type { CloneAt, Git } from "./whose.ts";

/** How long a step may take, in seconds: what asks this machine alone, and what may load a lot. */
const QUICK = 60;
const SLOW = 10 * 60;
/** And what takes a whole worktree away. */
const LONG = 15 * 60;

/** How often a fetch is tried, and a lock looked at: another git in the clone is over by then. A dropped connection as well. */
export const TRIES = 3;

/** Between two tries. */
export const PAUSE_MS = 4_000;

/** Git asks nobody anything, says it in English, and finds a repository also from a drive mounted in it. */
const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", GIT_DISCOVERY_ACROSS_FILESYSTEM: "1" };

/**
 * A fetch only brings `BRANCHES`, whatever the clone is set to, such as a mirror's: it moves no branch or tag of a person's,
 * drops no branch and no old object, and leaves submodules and FETCH_HEAD as they are.
 */
const GENTLE = [
	"--no-prune",
	"--no-auto-maintenance",
	"--no-write-fetch-head",
	"--no-tags",
	"--no-recurse-submodules",
	"--refmap=",
];
const BRANCHES = "+refs/heads/*:refs/remotes/origin/*";

/** Git, by how long it may take and what of its words is wanted. */
export type Gits = {
	/** For a quick question. */
	readonly git: Git;
	/** With time to load. */
	readonly slow: Git;
	/** With time to go through every file, for all it answers. */
	readonly whole: Git;
	/** With time to take a worktree away. */
	readonly long: Git;
};

/** Git through `commands`. `ended`: starts no other once it is over. */
export function gitWith(commands: Commands, ended: Context, context: Context): Gits {
	const run = (args: readonly string[], cwd: string, how: Pick<CommandOptions, "seconds" | "asks" | "whole">) => {
		ended.abortSignal?.throwIfAborted();
		return commands.run(["git", ...args], { cwd, env: GIT_ENV, ...how }, context);
	};
	return {
		git: (args, cwd, asks) => run(args, cwd, { seconds: QUICK, asks: asks !== undefined }),
		slow: (args, cwd) => run(args, cwd, { seconds: SLOW }),
		whole: (args, cwd) => run(args, cwd, { seconds: SLOW, whole: true }),
		long: (args, cwd) => run(args, cwd, { seconds: LONG }),
	};
}

export type Fetching = {
	readonly machine: string;
	readonly repository: string;
	readonly clone: CloneAt;
	/** Of all boards: two fetches at once in one clone fail each other. */
	readonly fetches: Turns;
	/** `PAUSE_MS`, but in tests. */
	readonly pauseMs: number;
	/** More of GitHub's refs whose commits are wanted. They get no name in the clone. */
	readonly also?: readonly string[];
};

/** Fetches into a clone, once no other fetch of ours is at work there. */
export function fetchOrigin(
	slow: Git,
	{ machine, repository, clone, fetches, pauseMs, also = [] }: Fetching,
	context: Context,
): Promise<Ran> {
	return fetches.take(`${machine} ${clone.common}`, async () => {
		for (let left = TRIES; ; left -= 1) {
			const ran = await slow(["fetch", ...GENTLE, "origin", BRANCHES, ...also], repository);
			if (ran.code === 0 || ran.code === "late" || left === 1) return ran;
			await sleep(pauseMs, context);
		}
	});
}

/** The end of what a command said, for the person who reads why it failed. */
export function endOf({ code, said }: Ran): string {
	const end = said.trim();
	return code === "late" ? `${end}\n(stopped: out of time)`.trim() : end;
}

/** `text` as one word of a command a person copies into a shell. */
export function quoted(text: string): string {
	return `'${text.replaceAll("'", "'\\''")}'`;
}
