// What the runs of the boards left on their machines, put together from what the store knows: which of them count as left, what
// the page shows of each, and which a person may throw away. Pure: the loop, the board and the page all go by it.
import type { PersonId, SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type CleanUp, isAtRest, isUnderWay, mayAskAnew, NEW_CLEAN_UP } from "./clean-ups.ts";
import type { BoardId, Remains } from "./contract.ts";
import { pullWhy } from "./keep-rules.ts";
import type { RunState } from "./runs.ts";

/** Names what a run left: by its board and issue, and, for one that the board let go of (`remains-store.ts`), its own name. */
export type OfRemains = { readonly board: BoardId; readonly issue: number; readonly orphan: string };

/** Where a run left what it has, and for whom it was there: `setter` said where agents work. `worked`: an agent was at work. */
export type Place = {
	readonly repo: string;
	readonly by: PersonId;
	readonly setter: PersonId;
	readonly machine: MachineId;
	readonly repository: string;
	readonly worktree: string;
	readonly branch: string;
	readonly worked: boolean;
};

/** A run that its board let go of. */
export type Orphan = OfRemains & Place;

/**
 * What one run left. `run`: the run itself, but for one the board let go of. `over`: nothing more is to come of it: its issue is
 * closed, or the board let go of it.
 */
export type Item = OfRemains &
	Place & { readonly clean: CleanUp; readonly over: boolean; readonly run: RunState | undefined };

type RunRow = RunState & { readonly board: BoardId; readonly issue: number; readonly repo: string };

/**
 * What `runs` and `orphans` have on their machines while nobody works there. `setterOf`: who set where a board's agents work.
 * `isClosed`: whether the newest look at GitHub shows that an issue of a board is closed.
 */
export function itemsOf(
	runs: readonly RunRow[],
	orphans: readonly Orphan[],
	cleanUps: readonly (OfRemains & CleanUp)[],
	setterOf: (board: BoardId) => PersonId | undefined,
	isClosed: (run: RunRow) => boolean,
): Item[] {
	const known = new Map(cleanUps.map((clean) => [keyOf(clean), clean]));
	const cleanOf = (of: OfRemains) => known.get(keyOf(of)) ?? NEW_CLEAN_UP;
	const ofRuns = runs.flatMap((run): Item[] => {
		const { board, issue, repo, by, machine, repository, worktree, branch, worked } = run;
		const of = { board, issue, orphan: "" };
		const clean = cleanOf(of);
		if (run.tree === "none" || !isAtRest(run)) return [];
		const reported = run.report?.pull ?? clean.reported;
		const place = { repo, by, setter: setterOf(board) ?? by, machine, repository, worktree, branch, worked };
		return [{ ...of, ...place, clean: { ...clean, reported }, over: isClosed(run), run }];
	});
	const ofOrphans = orphans.map((one): Item => ({ ...one, clean: cleanOf(one), over: true, run: undefined }));
	return [...ofRuns, ...ofOrphans];
}

export function keyOf({ board, issue, orphan }: OfRemains): string {
	return `${board} ${issue} ${orphan}`;
}

/** Whether `item` waits for its pull request, as far as anyone knows: that is open, or GitHub was not asked yet. */
function waitsForPull({ run, clean }: Item): boolean {
	return run?.stage === "pr" && clean.pull === null && !isUnderWay(clean);
}

/** Whether a person may have `item` checked again. Not while its pull request is open: its agent goes on with that. */
export function mayCheck(item: Item): boolean {
	return !waitsForPull(item) && mayAskAnew(item.clean);
}

/** Whether a person may throw `item` away. Not once something of it is being removed, also if that can't go on. */
export function mayThrowAway(item: Item): boolean {
	return mayCheck(item) && !isUnderWay(item.clean);
}

/** `item` as the board shows it at `now`; `undefined`: it is not among what is left. */
export function shownRemains(item: Item, now: number): Remains | undefined {
	if (waitsForPull(item)) return undefined;
	const { issue, orphan, repo, worktree, branch, clean } = item;
	const { stage, reported, checkedAt, pull } = clean;
	// Until someone looked, what is known without looking.
	const isUnseen = clean.why.length === 0 && !isUnderWay(clean);
	const why = isUnseen ? pullWhy({ pull, reported, branch }, now) : clean.why;
	return {
		issue,
		orphan,
		repo,
		worktree,
		branch,
		pull: reported,
		stage,
		why,
		checkedAt,
		mayCheck: mayCheck(item),
		mayThrow: mayThrowAway(item),
	};
}

/** Names the state of the run that `item` is of: any start, stop or end of it is another. */
export function stateOf({ run }: Item): string {
	return run === undefined ? "" : `${run.turn} ${run.since}`;
}

/** The sessions that worked for `item`, of which `stored` were kept as they began. */
export function sessionsOf({ run }: Item, stored: readonly SessionId[]): readonly SessionId[] {
	return [...new Set([...stored, ...(run === undefined || run.session === "" ? [] : [run.session])])];
}
