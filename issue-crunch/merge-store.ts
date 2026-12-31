// The merges' part of the coding agents' store (`coding-store.ts` serves it): the newest press to merge each pull request, what
// came of it, and the last merges the board saw. One object with the reviews and the runs, as a press holds only while those are what the person saw: the
// transaction that marks a press as sent reads them itself, and a freeze as well. Transactions run one after another, so
// nothing comes in between, and a press is sent to GitHub once, whatever restarts. Server code of this plugin only: who may
// merge is checked before (the things layer and `merges.ts`).
import {
	and,
	arr,
	type Brand,
	bool,
	type EpochMs,
	epochNow,
	eq,
	forbidden,
	int,
	json,
	method,
	nullable,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type Schema,
	SessionId,
	type StoreSelf,
	str,
	type Tx,
	unknown,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { BoardId, type Merge, Merged, MergePress, type Review } from "./contract.ts";
import { isFrozen } from "./freeze.ts";
import {
	type Against,
	type Candidate,
	isSamePress,
	LATE_MS,
	MERGE_PROBLEMS,
	type MergeProblem,
	type MergeStage,
	mergeBar,
	pressOf,
} from "./merge-rules.ts";
import { messages } from "./messages.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { runOfPull } from "./reviews.ts";
import { ACTIVE, type RunState } from "./runs.ts";

/** Names one press: they sort in the order people pressed. */
export type PressId = Brand<string, "ferro.issue-crunch.press">;
export const PressId = str<PressId>();

/**
 * A press, as the loop carries it out. `seen`: what the person saw. `since`: when it came to its stage. `pressedAt`: when the
 * person pressed. `detail`: GitHub's words for a refusal.
 */
export type PressRow = {
	readonly press: PressId;
	readonly board: BoardId;
	readonly repo: string;
	readonly by: PersonId;
	readonly seen: MergePress;
	readonly pressedAt: EpochMs;
	readonly stage: MergeStage;
	readonly since: EpochMs;
	readonly problem: MergeProblem | "none";
	readonly detail: string;
};

/** Presses one Pi keeps, one for each open pull request at most: more than people make. */
export const PRESSES_MAX = 1_000;

/**
 * A pull request as GitHub has it, for the last word on a press. `frozen`: whether the boards' store had its default branch
 * frozen just after GitHub answered, which counts beside the gate here.
 */
export type Looked = {
	readonly pull: Candidate & { readonly defaultBranch: string };
	readonly frozen: boolean;
};

/** Values that only this plugin's server code makes, typed there: nothing of them comes over a wire. */
const ofServer = <T>() => unknown() as Schema<T>;

const Problem = oneOf(...MERGE_PROBLEMS);

/** One press: a later one of the same pull request is another, so what is still done for the older changes nothing. */
const OF_PRESS = { board: BoardId, pull: int(), press: PressId };

/** The merges' members of the store. */
export const MERGE_MEMBERS = {
	presses: queries(ofServer<PressRow>(), { all: obj({}), ofBoard: obj({ board: BoardId }) }),
	/** The last pull requests that the board saw merged, the newest first. */
	merged: queries(Merged, { ofBoard: obj({ board: BoardId }) }),
	/** Whether a freeze closed the gate for merges; no row: none was switched yet. */
	gates: queries(bool(), { one: obj({ board: BoardId }) }),
	/**
	 * Closes or opens the gate that a freeze is for merges. The boards' store owns the freeze, and is another object, which no
	 * transaction here can read: so a freeze is told here first and lifted here last, and none is ever missed.
	 */
	gate: method(obj({ board: BoardId, frozen: bool() })),
	/** Stores a person's press; refused with why when it can't be merged, is not what they saw, or is being merged. */
	press: method(obj({ board: BoardId, repo: str(), by: PersonId, seen: MergePress, looked: ofServer<Looked>() })),
	/**
	 * The last word on a press, by what GitHub just said: `sent`, once, when all of it still holds, and then GitHub is asked at
	 * once; `refused`, and why is stored; `gone`: it is not under way any more.
	 */
	send: method(obj({ ...OF_PRESS, looked: ofServer<Looked>() }), oneOf("sent", "refused", "gone")),
	/** Ends a press: merged (`null`), or not, and why. */
	mergeOver: method(obj({ ...OF_PRESS, problem: nullable(Problem), detail: str() })),
	/** Drops what a look at `repo`, begun at `since`, shows to be over; `whole`: whether `pulls` are all that are open. */
	mergesSeen: method(
		obj({ board: BoardId, repo: str(), since: ofServer<EpochMs>(), pulls: arr(int()), whole: bool() }),
	),
};

const StoredReview = nullable(obj({ session: SessionId, head: str(), base: str() }));

/** One row per pull request that someone pressed Merge on, until it is seen closed. */
const Presses = issueCrunchPlugin.table("merge-presses", {
	version: 1,
	columns: {
		board: BoardId,
		pull: int(),
		press: PressId,
		repo: str(),
		by: PersonId,
		head: str(),
		base: str(),
		against: json(arr(str<Against>()), { version: 1 }),
		skipped: json(arr(str()), { version: 1 }),
		review: json(StoredReview, { version: 1 }),
		pressedAt: int<EpochMs>(),
		stage: str<MergeStage>(),
		since: int<EpochMs>(),
		problem: str<MergeProblem | "none">(),
		detail: str(),
	},
	key: ["board", "pull"],
});

/** One row per board whose freeze was switched since version 0.5.0. */
const Gates = issueCrunchPlugin.table("merge-gates", {
	version: 1,
	columns: { board: BoardId, frozen: bool() },
	key: ["board"],
});

/** How many merges a board remembers: more than a day brings. */
export const MERGED_MAX = 50;

/** One row per pull request that a board saw merged since version 0.7.0, the newest `MERGED_MAX` of them. */
const MergedPulls = issueCrunchPlugin.table("merged-pulls", {
	version: 1,
	columns: { board: BoardId, pull: int(), at: int<EpochMs>() },
	key: ["board", "pull"],
	indexes: { by_time: ["board", "at"] },
});

type OfPress = { readonly board: BoardId; readonly pull: number; readonly press: PressId };

/** What the merges need of the reviews and the runs, in the same transaction. */
export type SeenHand = {
	readonly review: (tx: Tx, board: BoardId, pull: number) => Promise<Pick<Review, "issue" | "report"> | undefined>;
	readonly runs: (tx: Tx, board: BoardId) => Promise<readonly (RunState & { readonly issue: number })[]>;
};

/** Makes the merges' members, in the store's factory. */
export function mergeMembers(self: StoreSelf<PiRoamPrincipal>, hand: SeenHand) {
	const presses = self.table(Presses);
	const gates = self.table(Gates);
	const mergedPulls = self.table(MergedPulls);
	const mergedOf = (board: BoardId) =>
		query(MergedPulls)
			.where((row) => eq(row.board, board))
			.orderBy((row) => row.at, "desc");
	/** Remembers that `pull` was merged `at`, and lets go of the oldest. */
	const saw = async (tx: Tx, board: BoardId, pull: number, at: EpochMs): Promise<void> => {
		const known = (await tx.page(mergedPulls, mergedOf(board), MERGED_MAX + 1)).items;
		const others = known.filter((one) => one.pull !== pull);
		for (const old of others.slice(MERGED_MAX - 1)) tx.delete(mergedPulls, { board, pull: old.pull });
		tx.put(mergedPulls, { board, pull, at });
	};
	/** The row of the very press `of`, while it is under way. */
	const underWay = async (tx: Tx, { board, pull, press }: OfPress) => {
		const row = await tx.get(presses, { board, pull });
		return row?.press === press && isUnderWay(row.stage) ? row : undefined;
	};
	/** Why what a person `seen` may not be merged by what there is now; `undefined`: it may. */
	const against = async (
		tx: Tx,
		board: BoardId,
		seen: MergePress,
		{ pull, frozen }: Looked,
	): Promise<MergeProblem | undefined> => {
		const closed = frozen || (await tx.get(gates, { board }))?.frozen === true;
		const bar = mergeBar(pull, seen, isFrozen(pull.base, pull.defaultBranch, closed));
		if (bar !== undefined && bar !== "unknown") return bar;
		const review = await hand.review(tx, board, seen.pull);
		const run = runOfPull(seen.pull, review, await hand.runs(tx, board));
		const now = pressOf(seen.pull, pull, review, run !== undefined && ACTIVE.has(run.stage));
		return isSamePress(seen, now) ? bar : "changed";
	};
	return {
		presses: self.queries(
			presses,
			{
				map: ({ pull, head, base, against, skipped, review, ...rest }): PressRow => ({
					...rest,
					seen: { pull, head, base, against, skipped, review },
				}),
			},
			{
				// The key's order, both.
				all: (_args: Record<never, never>) => query(Presses).orderBy((row) => row.board),
				ofBoard: ({ board }: { board: BoardId }) =>
					query(Presses)
						.where((row) => eq(row.board, board))
						.orderBy((row) => row.pull),
			},
		),
		merged: self.queries(
			mergedPulls,
			{ map: ({ pull, at }) => ({ pull, at }), reads: ["pull", "at"] },
			{ ofBoard: ({ board }: { board: BoardId }) => mergedOf(board) },
		),
		gates: self.queries(
			gates,
			{ map: ({ frozen }) => frozen, reads: ["frozen"] },
			{ one: ({ board }: { board: BoardId }) => query(Gates).where((row) => eq(row.board, board)) },
		),
		gate: ({ board, frozen }: { board: BoardId; frozen: boolean }, ctx: Ctx) =>
			self.tx(async (tx) => {
				tx.put(gates, { board, frozen });
				return null;
			}, ctx),
		press: (
			{
				board,
				repo,
				by,
				seen,
				looked,
			}: { board: BoardId; repo: string; by: PersonId; seen: MergePress; looked: Looked },
			ctx: Ctx,
		) =>
			self.tx(async (tx) => {
				const { pull } = seen;
				const row = await tx.get(presses, { board, pull });
				if (row !== undefined && (isUnderWay(row.stage) || row.stage === "done")) {
					throw forbidden(`issue-crunch: #${pull} is being merged already`, {
						message: messages.message("mergeUnderWay", pull),
					});
				}
				const problem = await against(tx, board, seen, looked);
				// GitHub may still be working it out: the loop waits for that.
				if (problem !== undefined && problem !== "unknown") {
					throw forbidden(`issue-crunch: #${pull} can't be merged (${problem})`, {
						message: messages.message(`mergeProblem_${problem}`),
					});
				}
				const now = epochNow();
				const fresh = { stage: "asked", since: now, pressedAt: now, problem: "none", detail: "" } as const;
				tx.put(presses, { board, press: uuidv7() as PressId, repo, by, ...seen, ...fresh });
				return null;
			}, ctx),
		send: ({ looked, ...of }: OfPress & { looked: Looked }, ctx: Ctx) =>
			self.tx(async (tx) => {
				const row = await underWay(tx, of);
				if (row?.stage !== "asked") return "gone";
				const { pull, head, base, against: told, skipped, review, pressedAt } = row;
				const now = epochNow();
				const problem =
					(await against(tx, of.board, { pull, head, base, against: told, skipped, review }, looked)) ??
					(now - pressedAt > LATE_MS ? "late" : undefined);
				if (problem !== undefined) {
					tx.put(presses, { ...row, stage: "refused", since: now, problem });
					return "refused";
				}
				tx.put(presses, { ...row, stage: "sent", since: now });
				return "sent";
			}, ctx),
		mergeOver: ({ problem, detail, ...of }: OfPress & { problem: MergeProblem | null; detail: string }, ctx: Ctx) =>
			self.tx(async (tx) => {
				const row = await underWay(tx, of);
				if (row === undefined) return null;
				const stage = problem === null ? "done" : "refused";
				const now = epochNow();
				tx.put(presses, { ...row, stage, since: now, problem: problem ?? "none", detail });
				if (problem === null) await saw(tx, of.board, of.pull, now);
				return null;
			}, ctx),
		mergesSeen: (
			{
				board,
				repo,
				since,
				pulls,
				whole,
			}: { board: BoardId; repo: string; since: EpochMs; pulls: readonly number[]; whole: boolean },
			ctx: Ctx,
		) =>
			self.tx(async (tx) => {
				const open = new Set(pulls);
				const mine = query(Presses).where((row) => and(eq(row.board, board), eq(row.repo, repo)));
				for (const { pull, stage, since: at } of (await tx.page(presses, mine, PRESSES_MAX)).items) {
					// The loop ends those itself: it knows what GitHub was asked.
					if (isUnderWay(stage) || at > since) continue;
					if (stage === "done" || (whole && !open.has(pull))) tx.delete(presses, { board, pull });
				}
				return null;
			}, ctx),
		/** Not a member: what the runs' and the clean-ups' own members do to the merges in their transactions. */
		hand: {
			saw,
			/** Forgets a board's presses, its gate and the merges it saw. */
			clear: (tx: Tx, board: BoardId) => {
				tx.deleteWhere(presses, (row) => eq(row.board, board));
				tx.delete(gates, { board });
				tx.deleteWhere(mergedPulls, (row) => eq(row.board, board));
			},
		},
	};
}

type Ctx = Parameters<StoreSelf<PiRoamPrincipal>["tx"]>[1];

/** Whether a press at `stage` is still to be carried out, or to be asked about. */
export function isUnderWay(stage: MergeStage): boolean {
	return stage === "asked" || stage === "sent";
}

/** A press as the board shows it. */
export function shownMerge({ seen: { pull, head, base }, stage, problem, detail }: PressRow): Merge {
	return { pull, stage, head, base, problem, detail };
}
