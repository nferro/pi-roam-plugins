// A run's worktree: a new one on a new branch of its own, then the board's setup script in it. Each step is stored before
// the next, so one cut short goes on where it was. Nothing on the machine is ever reset, removed or overwritten: a folder
// is gone on with only when git says that it is the run's (`whose.ts`), and what is in the way stays there, named with what
// a person can do about it. Every name is an argument of `git`, never part of a shell line.
import { type Context, sleep } from "@earendil-works/pi-roam/v1";
import { otherNames } from "./branches.ts";
import type { Trouble } from "./contract.ts";
import { endOf, fetchOrigin, gitWith, quoted, TRIES } from "./git.ts";
import type { Commands, Ran } from "./machine.ts";
import type { RunState, Tree } from "./runs.ts";
import type { Turns } from "./turns.ts";
import { type CloneAt, cloneAt, type Git, placeOf, type Whose, whoseIs } from "./whose.ts";

/** How long the setup script may take, in seconds. */
const SETUP = 15 * 60;

type Place = Pick<RunState, "base" | "branch" | "machine" | "repository" | "worktree" | "tree" | "worked">;

export type Making = {
	readonly issue: number;
	readonly place: Place;
	/** The board's setup script (`""`: none). */
	readonly script: string;
	readonly commands: Commands;
	/**
	 * Stores that what comes to be at its folder and on `branch` is this run's; else the name of the board whose run has them.
	 * `branch` is another than its place says when that was taken.
	 */
	readonly claim: (branch: string) => Promise<string | undefined>;
	/** Stores how far the worktree is. */
	readonly mark: (tree: Tree) => Promise<void>;
	/** Of all boards: two fetches at once in one clone fail each other. */
	readonly fetches: Turns;
	/** `PAUSE_MS`, but in tests. */
	readonly pauseMs: number;
	/** Ends when a person ends the run. It cuts the setup short, but no git: a killed one leaves half a worktree. */
	readonly ended: Context;
};

/** Makes the worktree, or goes on with it; answers what failed, `undefined` once it is ready. */
export async function makeWorktree(asked: Making, context: Context): Promise<Trouble | undefined> {
	let making = asked;
	const { place, commands, ended, mark } = making;
	const { repository, worktree, tree } = place;
	const { git, slow } = gitWith(commands, ended, context);

	const clone = await cloneAt(git, repository);
	if ("code" in clone) return trouble("clone", clone);
	const at = await placeOf(git, commands, worktree, clone, context);
	if (at === "inside") return { step: "insideClone", detail: worktree };
	if (at === "file") return { step: "folderTaken", detail: `${worktree}\nfound: a file above it` };
	if (at !== "outside") return trouble("clone", at);

	/** What keeps the run from the folder that is there (`undefined`: it is its own). */
	const inTheWay = (whose: Whose): Trouble | undefined => {
		if (whose.kind === "taken") return { step: "folderTaken", detail: `${worktree}\nfound: ${whose.found}` };
		return whose.kind === "cut" ? cutShort(making.place, whose) : undefined;
	};
	/** Runs the setup, then looks once more: that may take long, and may do anything. */
	const finished = async (): Promise<Trouble | undefined> => {
		const failed = (await setUp(making)) ?? inTheWay(await settled(making, git, clone, context));
		if (failed === undefined) await mark("ready");
		return failed;
	};

	const whose = await settled(making, git, clone, context);
	const wrong = inTheWay(whose);
	if (wrong !== undefined) return wrong;
	if (whose.kind === "nothing") {
		const added = await addWorktree(making, clone, slow, git, context);
		if ("step" in added) return added;
		making = { ...making, place: { ...place, ...added } };
		// Nothing was there: whatever the run had before, its setup is still to come.
		return finished();
	}
	// The run never set out to make one, so another board's run or a person did, on the very same branch.
	if (tree === "none") return { step: "folderTaken", detail: `${worktree}\nfound: a worktree on its branch` };
	if (tree === "ready") return undefined;
	// Git finished it, though maybe nobody heard so.
	await mark("made");
	return finished();
}

/** Whose the folder is, once no other git is at work in it. */
export async function settled(
	{
		place,
		commands,
		pauseMs,
	}: Pick<Making, "commands" | "pauseMs"> & { readonly place: Pick<Place, "worktree" | "branch"> },
	git: Git,
	clone: CloneAt,
	context: Context,
): Promise<Whose> {
	for (let left = TRIES; ; left -= 1) {
		const whose = await whoseIs(git, commands, place, clone, context);
		if (whose.kind !== "cut" || !whose.lock || left === 1) return whose;
		await sleep(pauseMs, context);
	}
}

/**
 * Makes the worktree where nothing is: on a new branch from the base, or on the run's own; answers which. `slow`: git with
 * time to load.
 */
async function addWorktree(
	{ place, claim, mark, fetches, pauseMs }: Making,
	clone: CloneAt,
	slow: Git,
	git: Git,
	context: Context,
): Promise<Trouble | { readonly branch: string }> {
	const { base, machine, repository, worktree, tree, worked } = place;
	const has = async (ref: string) =>
		(await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], repository)).code === 0;

	const fetched = await fetchOrigin(slow, { machine, repository, clone, fetches, pauseMs }, context);
	if (fetched.code !== 0) return trouble("fetch", fetched);
	const newest = `refs/remotes/origin/${base}`;
	if (!(await has(newest))) return { step: "base", detail: base };

	const pushedTo = (name: string) => `refs/remotes/origin/${name}`;
	const find = async (name: string) => ({
		pushed: await has(pushedTo(name)),
		branched: await has(`refs/heads/${name}`),
	});
	let { branch } = place;
	let { pushed, branched } = await find(branch);
	// A run that never set out to make one takes the next free name: whoever has this one keeps it.
	const names = tree === "none" ? otherNames(branch) : [];
	for (let next = names.shift(); next !== undefined && (pushed || branched); next = names.shift()) {
		branch = next;
		({ pushed, branched } = await find(branch));
	}
	// The run's only if it set out to make it, and holds nothing that its agents can't have done: before one was at work it
	// has no commit of its own, and is not on GitHub.
	const isNew = async () =>
		(await git(["merge-base", "--is-ancestor", `refs/heads/${branch}`, newest], repository)).code === 0;
	const taken = tree === "none" ? branched || pushed : !worked && (pushed || (branched && !(await isNew())));
	if (taken) {
		// The clone goes on naming one that is gone from GitHub: no fetch here takes a name away.
		const forget = (await has(pushedTo(place.branch)))
			? [`git -C ${quoted(repository)} branch -dr ${quoted(`origin/${place.branch}`)}`]
			: [];
		return { step: "branchTaken", detail: [place.branch, ...forget].join("\n") };
	}
	// Stays so when git fails: that takes the folder back, but not the branch, which the next try goes on with.
	const other = await claim(branch);
	if (other !== undefined) return { step: "otherBoard", detail: other };
	// No hook runs: preparing a worktree is the setup script's.
	const add = ["-c", "core.hooksPath=/dev/null", "worktree", "add"];
	const added = await slow(
		branched
			? [...add, worktree, branch]
			: // Work that was pushed is not left out.
				[...add, "--no-track", "-b", branch, worktree, pushed ? pushedTo(branch) : newest],
		repository,
	);
	if (added.code !== 0) {
		const [, how] = /missing but (already registered|locked) worktree/.exec(added.said) ?? [];
		if (how === undefined) return trouble("worktree", added);
		return { step: "unregistered", detail: howToUnlist({ repository, worktree }, how === "locked") };
	}
	await mark("made");
	return { branch };
}

/** A worktree whose folder is gone, and the commands that have git forget it. */
export function howToUnlist(
	{ repository, worktree }: Pick<Place, "repository" | "worktree">,
	isLocked: boolean,
): string {
	const inClone = `git -C ${quoted(repository)} worktree`;
	// Git keeps a locked one through a prune.
	const unlock = isLocked ? [`${inClone} unlock ${quoted(worktree)}`] : [];
	return [worktree, ...unlock, `${inClone} prune`].join("\n");
}

/** Runs the setup script. One cut short runs again from its start. */
async function setUp({ issue, place, script, commands, ended }: Making): Promise<Trouble | undefined> {
	const { repository, worktree } = place;
	ended.abortSignal?.throwIfAborted();
	if (script.trim() !== "") {
		const env = { CRUNCH_REPO: repository, CRUNCH_WORKTREE: worktree, CRUNCH_ISSUE: String(issue) };
		const ran = await commands.run(["sh", "-e", "-c", script], { cwd: worktree, env, seconds: SETUP }, ended);
		if (ran.code !== 0) return trouble(ran.code === "late" ? "setupSlow" : "setup", ran);
	}
	return undefined;
}

/**
 * A git was killed in the run's own worktree, and only a person can say that none is at work there any more. The commands
 * clear it; the one that deletes the folder is named only where no agent ever worked.
 */
export function cutShort(
	{ repository, worktree, worked }: Pick<Place, "repository" | "worktree" | "worked">,
	{ admin, index, lock }: { readonly admin: string; readonly index: boolean; readonly lock: boolean },
): Trouble {
	if (!index && !worked) {
		const remove = `git -C ${quoted(repository)} worktree remove --force --force ${quoted(worktree)}`;
		return { step: "halfMade", detail: `${worktree}\n${remove}` };
	}
	const commands = [
		...(lock ? [`rm ${quoted(`${admin}/index.lock`)}`] : []),
		// Without `--hard` it writes a new index, and leaves every file as it is; the second brings back those that are missing.
		...(index ? [] : [`git -C ${quoted(worktree)} reset`, `git -C ${quoted(worktree)} checkout-index -a`]),
	];
	return { step: "gitLocked", detail: [worktree, ...commands].join("\n") };
}

function trouble(step: Trouble["step"], ran: Ran): Trouble {
	return { step, detail: endOf(ran) };
}
