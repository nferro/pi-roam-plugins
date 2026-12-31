// The reviews' part of the coding agents' store (`coding-store.ts` serves it): one row per pull request that was reviewed or
// went back to its agent, and the models a board chose. Tables of their own, but one object with the runs, as sending a pull
// request back changes both: in one transaction, so nothing found is lost on the way and no round goes uncounted. What an
// event makes of a review is `reviews.ts`'s to say.
import {
	and,
	arr,
	bool,
	type EpochMs,
	epochNow,
	eq,
	forbidden,
	int,
	json,
	method,
	nul,
	nullable,
	obj,
	opt,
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
} from "@earendil-works/pi-roam/v1";
import { ModelChoice, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { isPlainBranch } from "./branches.ts";
import {
	BoardId,
	type CodeReport,
	type Head,
	type Review,
	ReviewLook,
	ReviewModels,
	ReviewReport,
	type ReviewTrouble,
	Rounds,
	ShownReview,
	type Snapshot,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { returnText } from "./return-text.ts";
import {
	type At,
	advanceReview,
	type Claims,
	type Counts,
	countReturn,
	type Facts,
	isInSlot,
	isSameReview,
	mayAsk,
	mayNote,
	mayReview,
	NO_ROUNDS,
	nextMove,
	REVIEWS_AT_ONCE,
	type Return,
	type ReviewEvent,
	type ReviewStage,
	type ReviewState,
	reasonToReturn,
	runOfPull,
	shownReviewOf,
	waitsForPerson,
} from "./reviews.ts";
import type { RunEvent, RunState } from "./runs.ts";

/** A review, with its board, repository and pull request. */
export type ReviewRow = ReviewState & { readonly board: BoardId; readonly repo: string; readonly pull: number };

/** Reviews of one Pi, read at most this many at a time: more than it has open pull requests. */
export const REVIEWS_MAX = 1_000;

/** Values that only this plugin's server code makes, typed there: nothing of them comes over a wire. */
const ofServer = <T>() => unknown() as Schema<T>;

/** Open pull requests as one look at GitHub found them, by number. `lookedAt`: when it began. */
export type Found = { readonly lookedAt: number; readonly pulls: readonly (Facts & { readonly pull: number })[] };

/** What a snapshot and the heads found with it say of the open pull requests, as the rules for reviews take it. */
export function factsOf({ pulls }: Snapshot, heads: readonly Head[]): Found["pulls"] {
	const headOf = new Map(heads.map((head) => [head.pull, head]));
	return pulls.flatMap(({ number, draft, conflict, checks, base }) => {
		const head = headOf.get(number);
		return head === undefined ? [] : [{ ...head, draft, conflict, checks, base }];
	});
}

const OF_PULL = { board: BoardId, pull: int() };

/** The reviews' members of the store. */
export const REVIEW_MEMBERS = {
	reviews: queries(ofServer<ReviewRow>(), { all: obj({}), ofBoard: obj({ board: BoardId }), one: obj(OF_PULL) }),
	reviewModels: queries(ReviewModels, { one: obj({ board: BoardId }) }),
	setReviewModel: method(obj({ board: BoardId, look: ReviewLook, model: nullable(ModelChoice) })),
	/**
	 * Does what is due for the pull requests of `repo` whose runs wait at `pr`: asks for a review, or sends one back to its
	 * agent, first in the queue. `quietMs`: `nextMove`'s.
	 */
	tend: method(obj({ board: BoardId, repo: str(), found: ofServer<Found>(), quietMs: int() })),
	/** The rounds of each issue whose pull request went back by itself. */
	rounds: queries(Rounds, { ofBoard: obj({ board: BoardId }) }),
	/** Queues a review that a person asks for; refused when none can be made now. */
	askReview: method(obj({ ...OF_PULL, repo: str(), issue: int(), by: PersonId, facts: ofServer<Facts>() })),
	/**
	 * Sends a pull request back to its agent for a person, who starts the count again; refused when it isn't their turn.
	 * `review`: the one they read, refused when there is another by now; left out: they were shown none of it.
	 */
	sendBack: method(
		obj({ ...OF_PULL, by: PersonId, note: str(), facts: ofServer<Facts>(), review: opt(nullable(ShownReview)) }),
	),
	/** Gives a queued review a slot, to look at `at`; answers it as it then is. `null`: it is not queued, or none is free. */
	beginReview: method(obj({ ...OF_PULL, turn: str(), at: ofServer<At>() }), nullable(ofServer<ReviewRow>())),
	/** Any other event of a review; answers whether it changed anything. */
	reviewStep: method(obj({ ...OF_PULL, event: ofServer<ReviewEvent>() }), bool()),
	/** The review of `pull`, if `session` makes it or just did; refused otherwise. */
	reviewGiven: method(obj({ ...OF_PULL, session: SessionId }), ofServer<ReviewRow>()),
	/** Takes `session`'s report; refused as `reviewGiven` is. */
	reviewReport: method(obj({ ...OF_PULL, session: SessionId, report: ReviewReport }), nul()),
	/** Drops a review whose session was put away: its pull request was not open any more when it was at `since`, or it is over. */
	forgetReview: method(obj({ ...OF_PULL, since: ofServer<EpochMs>() })),
};

// Stored without the wire's bounds, which may change without a new version of the table.
const StoredModel = nullable(
	obj({ provider: str<ProviderId>(), model: str<ModelId>(), thinking: str<ThinkingLevel>() }),
);

const StoredFull = obj({
	head: str(),
	base: str(),
	session: SessionId,
	findings: arr(
		obj({
			kind: str<ReviewReport["findings"][number]["kind"]>(),
			file: opt(str()),
			line: opt(int()),
			wrong: str(),
			shown: str(),
		}),
	),
	checked: str(),
	byHand: str(),
});
const StoredReport = nullable(StoredFull);

/** One row per pull request that was reviewed or went back, while it is open; its columns are `ReviewState`'s. */
export const Reviews = issueCrunchPlugin.table("reviews", {
	version: 1,
	columns: {
		board: BoardId,
		pull: int(),
		repo: str(),
		stage: str<ReviewStage>(),
		since: int<EpochMs>(),
		by: PersonId,
		issue: int(),
		turn: str(),
		attempt: int(),
		head: str(),
		base: str(),
		session: SessionId,
		briefedAt: int<EpochMs>(),
		heardAt: int<EpochMs>(),
		remindedAt: int<EpochMs>(),
		winding: bool(),
		trouble: json(nullable(obj({ step: str<ReviewTrouble["step"]>(), detail: str() })), { version: 1 }),
		report: json(StoredReport, { version: 1 }),
		claims: json(obj({ checked: str(), toCheck: str() }), { version: 1 }),
		answers: json(arr(obj({ to: str<Return>(), text: str() })), { version: 1 }),
		before: json(nullable(obj({ report: StoredFull, answer: str() })), { version: 1 }),
		due: bool(),
		returned: str<Return | "">(),
		over: bool(),
	},
	key: ["board", "pull"],
});

/** One row per issue whose pull request went back by itself, while its run is there. */
const RoundsOf = issueCrunchPlugin.table("review-rounds", {
	version: 1,
	columns: { board: BoardId, issue: int(), findingsBack: int(), fixesBack: int() },
	key: ["board", "issue"],
});

/** One row per board that chose a model. */
export const Models = issueCrunchPlugin.table("review-models", {
	version: 1,
	columns: {
		board: BoardId,
		review: json(StoredModel, { version: 1 }),
		recheck: json(StoredModel, { version: 1 }),
	},
	key: ["board"],
});

type OfPull = { readonly board: BoardId; readonly pull: number };

/** What the reviews need of the runs, in the same transaction. */
export type RunsHand = {
	/** The run of an issue (`undefined`: none). */
	readonly run: (tx: Tx, board: BoardId, issue: number) => Promise<(RunState & { readonly repo: string }) | undefined>;
	/** The runs of a board, with their issues. */
	readonly runs: (tx: Tx, board: BoardId) => Promise<readonly (RunState & RunNames)[]>;
	/** Writes what an event makes of a run; `undefined`: it changed nothing. */
	readonly apply: (
		tx: Tx,
		of: { readonly board: BoardId; readonly issue: number },
		event: RunEvent,
	) => Promise<RunState | "gone" | undefined>;
	/** The first place in a board's queue. */
	readonly firstPlace: (tx: Tx, board: BoardId) => Promise<number>;
	/** Keeps that `session` reviewed a pull request of an issue, to be archived with its run. */
	readonly reviewedBy: (tx: Tx, of: { readonly board: BoardId; readonly issue: number }, session: SessionId) => void;
};
type RunNames = { readonly issue: number; readonly repo: string };

/** Makes the reviews' members, in the store's factory, over its hand on the runs. */
export function reviewMembers(self: StoreSelf<PiRoamPrincipal>, hand: RunsHand) {
	const reviews = self.table(Reviews);
	const models = self.table(Models);
	const rounds = self.table(RoundsOf);
	const roundsOf = async (tx: Tx, board: BoardId, issue: number): Promise<Counts> =>
		(await tx.get(rounds, { board, issue })) ?? NO_ROUNDS;
	/** Writes what `event` makes of the review of `of`; answers whether it changed anything. */
	const apply = async (tx: Tx, of: OfPull, event: ReviewEvent, repo = ""): Promise<boolean> => {
		const at = { board: of.board, pull: of.pull };
		const row = await tx.get(reviews, at);
		const next = advanceReview(row, event, epochNow());
		if (next === undefined) return false;
		tx.put(reviews, { ...next, ...at, repo: row?.repo ?? repo });
		if (event.kind === "opened") await noteSessions(tx, of.board, next);
		return true;
	};
	/** Keeps the sessions that `review` names with the run whose pull request it is of. */
	const noteSessions = async (
		tx: Tx,
		board: BoardId,
		{ issue, session, report, before }: Pick<ReviewState, "issue" | "session" | "report" | "before">,
	): Promise<void> => {
		if ((await hand.run(tx, board, issue)) === undefined) return;
		for (const one of [session, report?.session, before?.report.session]) {
			if (one !== undefined && one !== "") hand.reviewedBy(tx, { board, issue }, one);
		}
	};
	/** Sends `of` back to the agent of `run` for `why`, with all that is to be done about it; `note`: a person's. */
	const giveBack = async (
		tx: Tx,
		of: OfPull,
		run: RunState & RunNames,
		{ why, facts, by, note }: { why: Return; facts: Facts; by: PersonId | undefined; note: string },
	): Promise<boolean> => {
		const review = await tx.get(reviews, { board: of.board, pull: of.pull });
		// While it works on it again its run holds no report: what it said of the pull request is kept here.
		const claims: Claims =
			run.report?.outcome === "pr"
				? { checked: run.report.checked ?? "", toCheck: run.report.toCheck ?? "" }
				: (review?.claims ?? { checked: "", toCheck: "" });
		const report: CodeReport = { outcome: "pr", pull: of.pull, ...claims };
		const answer = returnText({
			board: of.board,
			repo: run.repo,
			issue: run.issue,
			pull: of.pull,
			why,
			facts,
			review,
			note,
		});
		const place = await hand.firstPlace(tx, of.board);
		// The branch it goes into now, which the agent is told: a person may have changed it.
		const base = isPlainBranch(facts.base) ? facts.base : run.base;
		const back = { kind: "return", by: by ?? run.by, base, report, answer, place } as const;
		if ((await hand.apply(tx, { board: of.board, issue: run.issue }, back)) === undefined) return false;
		const at = { board: of.board, issue: run.issue };
		const { findingsBack, fixesBack } =
			by === undefined ? countReturn(await roundsOf(tx, of.board, run.issue), why) : NO_ROUNDS;
		tx.put(rounds, { ...at, findingsBack, fixesBack });
		return apply(tx, of, { kind: "return", why, issue: run.issue, by: back.by, claims }, run.repo);
	};
	return {
		reviews: self.queries(
			reviews,
			{ map: (row): ReviewRow => row },
			{
				// The key, all three.
				all: (_args: Record<never, never>) => query(Reviews).orderBy((row) => row.board),
				ofBoard: ({ board }: { board: BoardId }) =>
					query(Reviews)
						.where((row) => eq(row.board, board))
						.orderBy((row) => row.pull),
				one: ({ board, pull }: OfPull) =>
					query(Reviews).where((row) => and(eq(row.board, board), eq(row.pull, pull))),
			},
		),
		rounds: self.queries(
			rounds,
			{ map: ({ issue, findingsBack, fixesBack }) => ({ issue, findingsBack, fixesBack }) },
			{
				// The key.
				ofBoard: ({ board }: { board: BoardId }) =>
					query(RoundsOf)
						.where((row) => eq(row.board, board))
						.orderBy((row) => row.issue),
			},
		),
		reviewModels: self.queries(
			models,
			{ map: ({ review, recheck }) => ({ review, recheck }), reads: ["review", "recheck"] },
			{ one: ({ board }: { board: BoardId }) => query(Models).where((row) => eq(row.board, board)) },
		),
		setReviewModel: (
			{ board, look, model }: { board: BoardId; look: ReviewLook; model: ModelChoice | null },
			ctx: Ctx,
		) =>
			self.tx(async (tx) => {
				const row = (await tx.get(models, { board })) ?? { board, review: null, recheck: null };
				tx.put(models, { ...row, [look]: model });
				return null;
			}, ctx),
		tend: (
			{ board, repo, found, quietMs }: { board: BoardId; repo: string; found: Found; quietMs: number },
			ctx: Ctx,
		) =>
			self.tx(async (tx) => {
				const pulls = new Map(found.pulls.map((facts) => [facts.pull, facts]));
				for (const run of await hand.runs(tx, board)) {
					const pull = run.report?.pull;
					const facts = pull === undefined ? undefined : pulls.get(pull);
					if (run.stage !== "pr" || run.repo !== repo || pull === undefined || facts === undefined) continue;
					const times = { reportedAt: run.since, lookedAt: found.lookedAt, quietMs };
					const review = await tx.get(reviews, { board, pull });
					const move = nextMove(review, facts, await roundsOf(tx, board, run.issue), times);
					if (move === "wait") continue;
					const at = { head: facts.head, base: facts.base };
					if (move === "review") {
						await apply(tx, { board, pull }, { kind: "ask", by: run.by, issue: run.issue, at }, repo);
					} else await giveBack(tx, { board, pull }, run, { why: move, facts, by: undefined, note: "" });
				}
				return null;
			}, ctx),
		askReview: (
			{ board, pull, repo, issue, by, facts }: OfPull & { repo: string; issue: number; by: PersonId; facts: Facts },
			ctx: Ctx,
		) =>
			self.tx(async (tx) => {
				const run = await hand.run(tx, board, issue);
				const at = { head: facts.head, base: facts.base };
				const review = await tx.get(reviews, { board, pull });
				if (
					!mayAsk(review, facts, run?.stage) ||
					!(await apply(tx, { board, pull }, { kind: "ask", by, issue, at }, repo))
				) {
					throw forbidden(`issue-crunch: #${pull} can't be reviewed now`, {
						message: messages.message("noReviewNow", pull),
					});
				}
				return null;
			}, ctx),
		sendBack: (
			{
				board,
				pull,
				by,
				note,
				facts,
				review: read,
			}: OfPull & { by: PersonId; note: string; facts: Facts; review?: ShownReview | null | undefined },
			ctx: Ctx,
		) =>
			self.tx(async (tx) => {
				const review = await tx.get(reviews, { board, pull });
				if (read !== undefined && !isSameReview(read, shownReviewOf(review))) {
					throw forbidden(`issue-crunch: #${pull} has another review than the one that was read`, {
						message: messages.message("reviewChanged", pull),
					});
				}
				const run = runOfPull(pull, review, await hand.runs(tx, board));
				// Findings it was at when its run ended are still open, whatever came on top.
				const returned = review?.returned || undefined;
				const why = returned === "findings" ? returned : (reasonToReturn(review, facts) ?? returned ?? "findings");
				const may =
					waitsForPerson(review, facts, await roundsOf(tx, board, run?.issue ?? 0), run) ||
					(note.trim() !== "" && mayNote(review, facts, run));
				if (run === undefined || !may || !(await giveBack(tx, { board, pull }, run, { why, facts, by, note }))) {
					throw forbidden(`issue-crunch: #${pull} does not wait for a person to send it back`, {
						message: messages.message("noSendBack", pull),
					});
				}
				return null;
			}, ctx),
		beginReview: ({ board, pull, turn, at }: OfPull & { turn: string; at: At }, ctx: Ctx) =>
			self.tx(async (tx) => {
				const all = (await tx.page(reviews, query(Reviews), REVIEWS_MAX)).items;
				if (all.filter(isInSlot).length >= REVIEWS_AT_ONCE) return null;
				if (!(await apply(tx, { board, pull }, { kind: "begin", turn, at }))) return null;
				return (await tx.get(reviews, { board, pull })) ?? null;
			}, ctx),
		reviewStep: ({ board, pull, event }: OfPull & { event: ReviewEvent }, ctx: Ctx) =>
			self.tx((tx) => apply(tx, { board, pull }, event), ctx),
		reviewGiven: ({ board, pull, session }: OfPull & { session: SessionId }, ctx: Ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(reviews, { board, pull });
				// One whose report was taken a moment ago may say it again: `reviewed` answers that.
				const reported = row?.stage === "reviewed" && row.report?.session === session;
				if (row === undefined || !(mayReview(row, session) || reported)) throw notReviewing(board, pull);
				return row;
			}, ctx),
		reviewReport: (
			{ board, pull, session, report }: OfPull & { session: SessionId; report: ReviewReport },
			ctx: Ctx,
		) =>
			self.tx(async (tx) => {
				if (!(await apply(tx, { board, pull }, { kind: "report", session, report })))
					throw notReviewing(board, pull);
				return null;
			}, ctx),
		forgetReview: ({ board, pull, since }: OfPull & { since: EpochMs }, ctx: Ctx) =>
			self.tx(async (tx) => {
				const row = await tx.get(reviews, { board, pull });
				// Opened again meanwhile, and asked about: that is another one's.
				if (row !== undefined && (row.over || row.since === since)) {
					// Those of before version 0.6.0 were kept nowhere else.
					await noteSessions(tx, board, row);
					tx.delete(reviews, { board, pull });
				}
				return null;
			}, ctx),
		/** Not a member: what the runs' own members do to the reviews in their transactions. */
		hand: {
			/** Its agent reported `pull` again. */
			answered: (tx: Tx, of: OfPull, answer: string) => apply(tx, of, { kind: "answered", answer }),
			of: (tx: Tx, board: BoardId, pull: number) => tx.get(reviews, { board, pull }),
			/** A person has `issue` built from the start, or its run is gone. */
			startAnew: (tx: Tx, board: BoardId, issue: number) => tx.delete(rounds, { board, issue }),
			/** The reviews that hold a slot stay until the loop stopped their sessions, whatever becomes of the board. */
			clear: async (tx: Tx, board: BoardId, andModels: boolean) => {
				const mine = query(Reviews).where((row) => eq(row.board, board));
				for (const row of (await tx.page(reviews, mine, REVIEWS_MAX)).items) {
					if (isInSlot(row)) tx.put(reviews, { ...row, over: true });
					else tx.delete(reviews, { board, pull: row.pull });
				}
				tx.deleteWhere(rounds, (row) => eq(row.board, board));
				if (andModels) tx.delete(models, { board });
			},
		},
	};
}

type Ctx = Parameters<StoreSelf<PiRoamPrincipal>["tx"]>[1];

/** The refusal of a session that reviews another pull request, or none any more. */
function notReviewing(board: BoardId, pull: number) {
	return forbidden(
		`issue-crunch: this session does not review #${pull} on board ${board}, or that review is over. There is nothing more to do for it`,
		{ message: messages.message("notReviewing", pull) },
	);
}

/** `review` as the board shows it. */
export function shownReview(row: ReviewRow): Review {
	const { pull, issue, stage, since, head, base, session, trouble, report } = row;
	const { answers, before, due, returned } = row;
	const shown = { pull, issue, stage, since, head, base, session, trouble, report };
	return { ...shown, answers: [...answers], before, due, returned };
}
