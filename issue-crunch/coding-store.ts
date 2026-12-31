// The coding agents' store: where each board's agents work, its runs, and the notes about issues that left its queue. Tables
// of their own beside the boards' and triage's. What an event makes of a run is `runs.ts`'s to say; here each one is a
// transaction, and those run one after another, so no slot is given twice. The reviews, the merges and the clean-ups are part of
// it (`review-store.ts`, `merge-store.ts`, `remains-store.ts`).
// Server code of this plugin only: it checks no caller, but which session a run belongs to.
import {
	and,
	arr,
	type Brand,
	bool,
	type Context,
	type EpochMs,
	epochNow,
	eq,
	type FacetHost,
	forbidden,
	int,
	json,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type Schema,
	SessionId,
	type Static,
	str,
	type Tx,
	unknown,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { worktreeOf } from "./branches.ts";
import { BoardId, type CodeReport, CodingReport, type Run, type Trouble, Workplace } from "./contract.ts";
import { MERGE_MEMBERS, mergeMembers } from "./merge-store.ts";
import { messages } from "./messages.ts";
import type { Outcome } from "./outcomes.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { REMAINS_MEMBERS, remainsMembers } from "./remains-store.ts";
import { REVIEW_MEMBERS, reviewMembers } from "./review-store.ts";
import {
	ACTIVE,
	advance,
	IN_SLOT,
	isReturn,
	type LeftWhy,
	mayReport,
	type RunEvent,
	type RunState,
	type Stage,
	type Tree,
} from "./runs.ts";

/** A run, with its board, repository and issue. */
export type RunRow = RunState & { readonly board: BoardId; readonly repo: string; readonly issue: number };

/** Names one start of a run, and never another. */
export type Turn = Brand<string, "ferro.issue-crunch.turn">;

/**
 * Where a board's agents work, for the repository it was set for, and who set it: their right to use the machine is what its
 * setup script runs on. `paused`: the issue whose failure paused the queue (0: it isn't).
 */
export const PlaceRow = obj({ board: BoardId, repo: str(), workplace: Workplace, by: PersonId, paused: int() });
export type PlaceRow = Static<typeof PlaceRow>;

/** Values that only this plugin's server code makes, typed there: nothing of them comes over a wire. */
const ofServer = <T>() => unknown() as Schema<T>;

/** Runs of one Pi, read at most this many at a time: more than people queue. */
export const RUNS_MAX = 1_000;

/** Boards one Pi has a workplace for, read at once. */
export const PLACES_MAX = 500;

/** One issue that left the queue, and why. */
const LeftRow = obj({ issue: int(), why: ofServer<LeftWhy>() });

const OF_ISSUE = { board: BoardId, issue: int() };

export const CodingStore = issueCrunchPlugin.local("coding", {
	version: 4,
	params: {},
	members: {
		...REVIEW_MEMBERS,
		...MERGE_MEMBERS,
		...REMAINS_MEMBERS,
		/** `all`: by board, then issue. `ofBoard`: in the queue's order. */
		runs: queries(ofServer<RunRow>(), { all: obj({}), ofBoard: obj({ board: BoardId }), one: obj(OF_ISSUE) }),
		places: queries(PlaceRow, { all: obj({}), one: obj({ board: BoardId }) }),
		left: queries(LeftRow, { ofBoard: obj({ board: BoardId }) }),
		setPlace: method(obj({ board: BoardId, repo: str(), workplace: Workplace, by: PersonId })),
		resume: method(obj({ board: BoardId })),
		dismissLeft: method(obj({ board: BoardId })),
		/** Queues an issue, last; refused while its run is under way. */
		queue: method(obj({ ...OF_ISSUE, repo: str(), by: PersonId })),
		/**
		 * Queues a run to go on with a person's answer, first; refused when it doesn't wait for one. `since`: when it came to wait
		 * with the question they saw, refused when that is another by now; left out: nobody knows which they saw.
		 */
		answer: method(obj({ ...OF_ISSUE, by: PersonId, answer: str(), since: opt(int()) })),
		toTop: method(obj(OF_ISSUE)),
		unqueue: method(obj(OF_ISSUE)),
		stop: method(obj(OF_ISSUE)),
		/** Takes an issue whose start GitHub speaks against from the queue, and notes why. */
		leave: method(obj({ ...OF_ISSUE, why: ofServer<LeftWhy>() })),
		/**
		 * Gives the queued run of `issue`, of `epic` (0: none), a slot, to start from `base` on `branch`; answers it as it then is. `null`: it is not
		 * queued any more, no slot is free, the queue is paused, or the board says nowhere to work.
		 */
		begin: method(
			obj({ ...OF_ISSUE, turn: ofServer<Turn>(), epic: int(), base: str(), branch: str() }),
			nullable(ofServer<RunRow>()),
		),
		/**
		 * Stores that a run being prepared sets out to make its worktree, and its branch as `branch`. `by`: the
		 * board whose run did so for the same folder or branch, as git can't tell the two apart. `ended`: a person ended the
		 * run meanwhile.
		 */
		claim: method(
			obj({ ...OF_ISSUE, turn: str(), branch: str() }),
			obj({ kind: oneOf("claimed", "taken", "ended"), by: opt(BoardId) }),
		),
		/** Any other event of a run; answers whether it changed anything. A failure pauses the board's queue. */
		step: method(obj({ ...OF_ISSUE, event: ofServer<RunEvent>() }), bool()),
		/** The run of `issue`, if `session` may report on it; refused otherwise. */
		given: method(obj({ ...OF_ISSUE, session: SessionId }), ofServer<RunRow>()),
		/** Takes `session`'s report, and with a pull request what it answers to a review; refused as `given` is. */
		report: method(obj({ board: BoardId, session: SessionId, report: CodingReport }), nul()),
		/** Ends the runs whose issue a look at `repo` no longer found among the `open` ones. */
		seen: method(obj({ board: BoardId, repo: str(), open: arr(int()) })),
		/**
		 * Forgets all of a board that names another repository, but for its models for reviews and what its runs have on a
		 * machine. Safe to repeat.
		 */
		forget: method(obj({ board: BoardId })),
		/** Forgets a board that is gone. Safe to repeat. */
		clear: method(obj({ board: BoardId })),
	},
});

// Stored without the wire's bounds, which may change without a new version of the table.
const StoredWorkplace = obj({
	machine: str<MachineId>(),
	repository: str(),
	worktrees: str(),
	atOnce: int(),
	setup: str(),
	checks: str(),
	notes: str(),
	model: nullable(obj({ provider: str<ProviderId>(), model: str<ModelId>(), thinking: str<ThinkingLevel>() })),
});
const StoredReport = nullable(
	obj({
		outcome: str<Outcome>(),
		pull: opt(int()),
		checked: opt(str()),
		toCheck: opt(str()),
		blocker: opt(str()),
		question: opt(str()),
		options: opt(arr(str())),
		pick: opt(str()),
		evidence: opt(str()),
	}),
);
const StoredTrouble = nullable(obj({ step: str<Trouble["step"]>(), detail: str() }));

/** One row per issue that was ever queued and is still open, or has something on a machine; its columns are `RunState`'s. */
const Runs = issueCrunchPlugin.table("coding-runs", {
	version: 1,
	columns: {
		board: BoardId,
		issue: int(),
		repo: str(),
		stage: str<Stage>(),
		since: int<EpochMs>(),
		place: int(),
		by: PersonId,
		turn: str(),
		resume: bool(),
		answer: str(),
		halt: bool(),
		quiet: bool(),
		epic: int(),
		base: str(),
		branch: str(),
		machine: str<MachineId>(),
		repository: str(),
		worktree: str(),
		tree: str<Tree>(),
		worked: bool(),
		session: SessionId,
		remindedAt: int<EpochMs>(),
		retriedAt: int<EpochMs>(),
		report: json(StoredReport, { version: 1 }),
		trouble: json(StoredTrouble, { version: 1 }),
	},
	key: ["board", "issue"],
	indexes: { by_place: ["board", "place", "issue"] },
});

/** One row per board that said where its agents work. */
const Places = issueCrunchPlugin.table("coding-places", {
	version: 1,
	columns: {
		board: BoardId,
		repo: str(),
		workplace: json(StoredWorkplace, { version: 1 }),
		by: PersonId,
		paused: int(),
	},
	key: ["board"],
});

/** One row per issue that left a queue by itself, until a person has seen it. */
const Left = issueCrunchPlugin.table("coding-left", {
	version: 1,
	columns: { board: BoardId, issue: int(), why: str<LeftWhy>() },
	key: ["board", "issue"],
});

/** Serves `CodingStore` on `host`. */
export function serveCodingStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CodingStore, (_params, self) => {
		const runs = self.table(Runs);
		const places = self.table(Places);
		const left = self.table(Left);
		type Of = { readonly board: BoardId; readonly issue: number };
		const ofBoard = (board: BoardId) =>
			query(Runs)
				.where((row) => eq(row.board, board))
				.orderBy((row) => row.place);
		/** Writes what `event` makes of the run of `of`; answers it, or `undefined` when nothing changed. */
		const apply = async (tx: Tx, of: Of, event: RunEvent, repo?: string): Promise<RunState | "gone" | undefined> => {
			const at = { board: of.board, issue: of.issue };
			const row = await tx.get(runs, at);
			if (STARTS.has(event.kind)) {
				const shut = await remains.shut(tx, at);
				// Someone who talks to its agent sees to files that are missing themselves.
				if (shut !== undefined && (shut !== "remainsPartly" || SENDS.has(event.kind))) return undefined;
			}
			const next = advance(row, event, epochNow());
			if (next === undefined) return undefined;
			if (next === "gone") {
				tx.delete(runs, at);
				await remains.drop(tx, at);
			} else {
				tx.put(runs, { ...next, ...at, repo: row?.repo ?? repo ?? "" });
				await remains.followed(tx, at, row, next, reportedBy(event, next));
			}
			if (event.kind === "closed") reviews.startAnew(tx, of.board, of.issue);
			if (event.kind === "failed" || event.kind === "unprepared")
				tx.update(places, { board: of.board }, { paused: of.issue });
			return next;
		};
		/** The first or the last place in `board`'s queue, past all that are taken. */
		const placeAt = async (tx: Tx, board: BoardId, end: "first" | "last"): Promise<number> => {
			const taken = (await tx.page(runs, ofBoard(board), RUNS_MAX)).items.map(({ place }) => place);
			return end === "first" ? Math.min(1, ...taken) - 1 : Math.max(0, ...taken) + 1;
		};
		const { hand: reviews, ...ofReviews } = reviewMembers(self, {
			run: (tx, board, issue) => tx.get(runs, { board, issue }),
			runs: async (tx, board) => (await tx.page(runs, ofBoard(board), RUNS_MAX)).items,
			apply: (tx, of, event) => apply(tx, of, event),
			firstPlace: (tx, board) => placeAt(tx, board, "first"),
			reviewedBy: (tx, of, session) => remains.reviewedBy(tx, of, session),
		});
		const { hand: remains, ...ofRemains } = remainsMembers(self, {
			run: (tx, board, issue) => tx.get(runs, { board, issue }),
			allRuns: async (tx) => (await tx.page(runs, query(Runs), RUNS_MAX)).items,
			dropRun: (tx, board, issue) => {
				tx.delete(runs, { board, issue });
				reviews.startAnew(tx, board, issue);
			},
			sawMerged: (tx, board, pull, at) => merges.saw(tx, board, pull, at),
		});
		const { hand: merges, ...ofMerges } = mergeMembers(self, {
			review: reviews.of,
			runs: async (tx, board) => (await tx.page(runs, ofBoard(board), RUNS_MAX)).items,
		});
		const forget = (board: BoardId, ctx: Context, andModels: boolean) =>
			change(ctx, async (tx) => {
				// With the board its runs go too: nobody is left to show them to. Without, what they have on a machine stays known.
				if (andModels) remains.clear(tx, board);
				const setter = (await tx.get(places, { board }))?.by;
				for (const run of andModels ? [] : (await tx.page(runs, ofBoard(board), RUNS_MAX)).items) {
					if (run.tree === "none") await remains.drop(tx, run);
					else await remains.letGo(tx, run, setter ?? run.by);
				}
				// A run being prepared finds its row gone and stops.
				tx.deleteWhere(runs, (row) => eq(row.board, board));
				tx.deleteWhere(left, (row) => eq(row.board, board));
				tx.delete(places, { board });
				await reviews.clear(tx, board, andModels);
				merges.clear(tx, board);
			});
		const change = (ctx: Context, run: (tx: Tx) => Promise<void>) =>
			self.tx(async (tx) => {
				await run(tx);
				return null;
			}, ctx);
		return {
			...ofReviews,
			...ofMerges,
			...ofRemains,
			runs: self.queries(
				runs,
				{ map: (row): RunRow => row },
				{
					// The key's order.
					all: (_args: Record<never, never>) => query(Runs).orderBy((row) => row.board),
					// `by_place`.
					ofBoard: ({ board }: { board: BoardId }) => ofBoard(board),
					one: ({ board, issue }: Of) =>
						query(Runs).where((row) => and(eq(row.board, board), eq(row.issue, issue))),
				},
			),
			places: self.queries(
				places,
				{ map: (row): PlaceRow => row },
				{
					all: (_args: Record<never, never>) => query(Places).orderBy((row) => row.board),
					one: ({ board }: { board: BoardId }) => query(Places).where((row) => eq(row.board, board)),
				},
			),
			left: self.queries(
				left,
				{ map: ({ issue, why }) => ({ issue, why }), reads: ["issue", "why"] },
				{
					ofBoard: ({ board }: { board: BoardId }) =>
						query(Left)
							.where((row) => eq(row.board, board))
							.orderBy((row) => row.issue),
				},
			),
			setPlace: ({ board, repo, workplace, by }, ctx) =>
				change(ctx, async (tx) => {
					const paused = (await tx.get(places, { board }))?.paused ?? 0;
					tx.put(places, { board, repo, workplace, by, paused });
				}),
			resume: ({ board }, ctx) => change(ctx, async (tx) => tx.update(places, { board }, { paused: 0 })),
			dismissLeft: ({ board }, ctx) =>
				change(ctx, async (tx) => tx.deleteWhere(left, (row) => eq(row.board, board))),
			queue: ({ board, issue, repo, by }, ctx) =>
				change(ctx, async (tx) => {
					const shut = await remains.shut(tx, { board, issue });
					if (shut !== undefined) {
						throw forbidden(`issue-crunch: nothing can start in the worktree of #${issue} (${shut})`, {
							message: messages.message(shut, issue),
						});
					}
					// One whose answer is still on its way keeps its place before the others.
					const before = await tx.get(runs, { board, issue });
					const answered = before?.resume === true;
					// With nothing on its way to its agent a person has it built from the start.
					if (!answered && (before?.answer ?? "") === "") reviews.startAnew(tx, board, issue);
					const place = await placeAt(tx, board, answered ? "first" : "last");
					if ((await apply(tx, { board, issue }, { kind: "queue", by, place }, repo)) === undefined) {
						throw forbidden(`issue-crunch: #${issue} is being built already`, {
							message: messages.message("stillBusy", issue),
						});
					}
					tx.delete(left, { board, issue });
				}),
			answer: ({ board, issue, by, answer, since }, ctx) =>
				change(ctx, async (tx) => {
					const run = await tx.get(runs, { board, issue });
					if (run?.stage === "waiting" && since !== undefined && run.since !== since) {
						throw forbidden(`issue-crunch: #${issue} asks something else than what was answered`, {
							message: messages.message("questionChanged", issue),
						});
					}
					const place = await placeAt(tx, board, "first");
					if ((await apply(tx, { board, issue }, { kind: "answer", by, answer, place })) === undefined) {
						throw forbidden(`issue-crunch: #${issue} waits for no answer`, {
							message: messages.message("noQuestion", issue),
						});
					}
				}),
			toTop: ({ board, issue }, ctx) =>
				change(ctx, async (tx) => {
					await apply(tx, { board, issue }, { kind: "move", place: await placeAt(tx, board, "first") });
				}),
			unqueue: ({ board, issue }, ctx) =>
				change(ctx, async (tx) => void (await apply(tx, { board, issue }, { kind: "leave" }))),
			stop: ({ board, issue }, ctx) =>
				change(ctx, async (tx) => void (await apply(tx, { board, issue }, { kind: "stop" }))),
			leave: ({ board, issue, why }, ctx) =>
				change(ctx, async (tx) => {
					const next = await apply(tx, { board, issue }, { kind: why === "closed" ? "closed" : "leave" });
					if (next !== undefined) tx.put(left, { board, issue, why });
				}),
			begin: ({ board, issue, turn, ...from }, ctx) =>
				self.tx(async (tx) => {
					const place = await tx.get(places, { board });
					const row = await tx.get(runs, { board, issue });
					if (place === undefined || place.paused !== 0 || row?.repo !== place.repo) return null;
					const all = (await tx.page(runs, ofBoard(board), RUNS_MAX)).items;
					if (all.filter(({ stage }) => IN_SLOT.has(stage)).length >= place.workplace.atOnce) return null;
					const { machine, repository, worktrees } = place.workplace;
					const plan = { ...from, machine, repository, worktree: worktreeOf(worktrees, issue) };
					const next = await apply(tx, { board, issue }, { kind: "begin", turn, plan });
					return next === undefined || next === "gone" ? null : { ...next, board, issue, repo: row.repo };
				}, ctx),
			claim: ({ board, issue, turn, branch }, ctx) =>
				self.tx(async (tx) => {
					const run = await tx.get(runs, { board, issue });
					if (run === undefined) return { kind: "ended" };
					for (const one of (await tx.page(runs, query(Runs), RUNS_MAX)).items) {
						if (one.board === board || one.tree === "none" || one.machine !== run.machine) continue;
						const sameBranch = one.repository === run.repository && one.branch === branch;
						if (sameBranch || one.worktree === run.worktree) return { kind: "taken", by: one.board };
					}
					const holder = await remains.holder(tx, { ...run, branch });
					if (holder !== undefined) return { kind: "taken", by: holder };
					const next = await apply(tx, { board, issue }, { kind: "tree", turn, tree: "claimed", branch });
					return { kind: next === undefined ? "ended" : "claimed" };
				}, ctx),
			step: ({ board, issue, event }, ctx) =>
				self.tx(async (tx) => (await apply(tx, { board, issue }, event)) !== undefined, ctx),
			given: ({ board, issue, session }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(runs, { board, issue });
					if (row === undefined || !mayReport(row, session)) throw notGiven(board, issue);
					return row;
				}, ctx),
			report: ({ board, session, report: { issue, answers = "", ...report } }, ctx) =>
				change(ctx, async (tx) => {
					if ((await apply(tx, { board, issue }, { kind: "report", session, report })) === undefined) {
						throw notGiven(board, issue);
					}
					if (report.outcome === "pr") {
						await reviews.answered(tx, { board, pull: report.pull ?? 0 }, answers.trim());
					}
				}),
			seen: ({ board, repo, open }, ctx) =>
				change(ctx, async (tx) => {
					const found = new Set(open);
					for (const row of (await tx.page(runs, ofBoard(board), RUNS_MAX)).items) {
						if (row.repo !== repo || found.has(row.issue)) continue;
						const next = await apply(tx, row, { kind: "closed" });
						if (next !== undefined && row.stage === "queued")
							tx.put(left, { board, issue: row.issue, why: "closed" });
					}
				}),
			forget: ({ board }, ctx) => forget(board, ctx, false),
			clear: ({ board }, ctx) => forget(board, ctx, true),
		};
	});
}

/** The events that have a run go on in its worktree. None of them counts while that is being removed. */
const STARTS: ReadonlySet<RunEvent["kind"]> = new Set(["queue", "answer", "return", "begin", "woke", "report"]);

/** Those of them by which the board itself sends an agent there. */
const SENDS: ReadonlySet<RunEvent["kind"]> = new Set(["queue", "answer", "return"]);

/** The pull request that a run which came to be `run` by `event` has now (0: none yet); `undefined`: the same as before. */
function reportedBy(event: RunEvent, run: RunState): number | undefined {
	if (event.kind === "report" || event.kind === "return") return isReturn(event) ? event.report.pull : undefined;
	// Built from the start: an older pull request says nothing of what comes now.
	return event.kind === "queue" && !run.resume && run.answer === "" ? 0 : undefined;
}

/** The refusal of a session that builds another issue, or none any more. */
function notGiven(board: BoardId, issue: number) {
	return forbidden(
		`issue-crunch: this session does not build #${issue} on board ${board}, or a person ended or answered it`,
		{
			message: messages.message("notBuilding", issue),
		},
	);
}

/** `run` as the board shows it. */
export function shownRun({
	issue,
	stage,
	since,
	session,
	base,
	branch,
	worktree,
	tree,
	resume,
	halt,
	...rest
}: RunRow): Run {
	return {
		issue,
		stage,
		since,
		session,
		base,
		branch,
		worktree: tree === "none" ? "" : worktree,
		answered: resume && stage === "queued",
		halting: halt,
		report: rest.report as CodeReport | null,
		trouble: rest.trouble,
	};
}

/** The issues of `runs` that are under way: triage leaves them alone. */
export function underWay(runs: readonly RunRow[]): ReadonlySet<number> {
	return new Set(runs.filter(({ stage }) => ACTIVE.has(stage)).map(({ issue }) => issue));
}
