// Reviews at work: one loop on the server that sees to the pull requests agents opened (a review, or a way back to the agent),
// gives each queued review one of two slots and a session, and follows that to its report. What is due when is `reviews.ts`'s
// to say, and what a session's state leads to `steps.ts`'s. Every step is stored before the next, so after a restart the loop
// goes on from what the store says.
import {
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
	sleep,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { CodingStore, RUNS_MAX, type RunRow } from "./coding-store.ts";
import type { BoardId, ReviewTrouble, Snapshot } from "./contract.ts";
import type { Desk, DeskOf } from "./desk.ts";
import { PAUSE_MS, TRIES } from "./git.ts";
import { changed } from "./looks.ts";
import { type MachinesOf, NotAllowed } from "./machine.ts";
import { reviewModel } from "./models.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { reviewBriefOf, reviewReminderOf } from "./review-brief.ts";
import { bringPull, type Fetcher } from "./review-fetch.ts";
import { type Found, factsOf, REVIEWS_MAX, type ReviewRow } from "./review-store.ts";
import { type At, isInSlot, isRecheck, NO_ROUNDS, nextMove, REVIEWS_AT_ONCE, type ReviewEvent } from "./reviews.ts";
import { bounded, Standings, wordsOf } from "./standings.ts";
import { nextStep } from "./steps.ts";
import { BoardStore, type HeadsRow } from "./store.ts";
import { Superseded, Tasks } from "./tasks.ts";
import type { Pace } from "./triage-loop.ts";
import type { Turns } from "./turns.ts";

/** Boards one Pi looks after; more than a person makes. */
const BOARDS_MAX = 500;

/** What the loop works with. `retryMs`: `RETRY_MS`, but in tests. `fetches`: shared with the coding agents. */
export type ReviewParts = {
	readonly deskOf: DeskOf;
	readonly machinesOf: MachinesOf;
	readonly pace: Pace;
	readonly retryMs: number;
	readonly fetches: Turns;
};

/** Starts the loop on `host`. */
export function serveReviewLoop(
	host: FacetHost<PiRoamPrincipal>,
	{ deskOf, machinesOf, pace, retryMs, fetches }: ReviewParts,
): void {
	contribute(host, issueCrunchPlugin.id("review-loop"), (self) => {
		const store = self.get(CodingStore, {});
		const boards = self.get(BoardStore, {});
		const desk = deskOf(self);
		const fetcher = { machines: machinesOf(self), fetches, pauseMs: Math.min(PAUSE_MS, retryMs) };
		// A look at GitHub, a report of an agent or a reviewer, and a person's press all may make something due.
		const news = self.derive(
			[
				self.liveQuery(store.reviews.all, {}, { first: REVIEWS_MAX }),
				self.liveQuery(store.runs.all, {}, { first: RUNS_MAX }),
				self.liveQuery(boards.heads.all, {}, { first: BOARDS_MAX }),
			],
			([reviews, runs, heads]) => ({ reviews: reviews.rows, runs: runs.rows, heads: heads.rows }),
		);
		self.onLive(async (ctx) => {
			const reviewing = new Reviewing(
				{ store, boards, desk, fetcher, settleMs: pace.settleMs, quietMs: retryMs },
				ctx,
				retryMs,
			);
			try {
				while (ctx.abortSignal?.aborted !== true) {
					const seen = news.value;
					// Read as stored now: what is shown may be a commit behind.
					const looks = (await boards.heads.all.page({}, BOARDS_MAX, ctx)).items;
					const runs = (await store.runs.all.page({}, RUNS_MAX, ctx)).items;
					const reviews = (await store.reviews.all.page({}, REVIEWS_MAX, ctx)).items;
					await reviewing.turn(looks, runs, reviews);
					const due = reviews.some((review) => review.stage === "queued" || isInSlot(review));
					await changed(news, seen, due ? pace.everyMs : Number.POSITIVE_INFINITY, ctx);
				}
			} finally {
				// The next loop finds nobody else at work.
				await reviewing.over();
			}
		});
	});
}

type Stores = {
	readonly store: Reference<typeof CodingStore>;
	readonly boards: Reference<typeof BoardStore>;
	readonly desk: Desk;
	readonly fetcher: Fetcher;
	readonly settleMs: number;
	/** How long GitHub may still have no check to show that is about to run. */
	readonly quietMs: number;
};

/** What a board's newest look at GitHub found, for its reviews. */
type Seen = { readonly snapshot: Snapshot; readonly found: Found; readonly whole: boolean };

/** The loop's hands: what it does with one review. */
class Reviewing {
	readonly #with: Stores;
	readonly #standings: Standings;
	readonly #tasks: Tasks;
	readonly #ctx: Context;

	constructor(stores: Stores, ctx: Context, retryMs: number) {
		this.#with = stores;
		this.#standings = new Standings(stores.desk, stores.settleMs, ctx);
		this.#tasks = new Tasks(ctx, retryMs);
		this.#ctx = ctx;
	}

	/** Does what is due by `looks`, the newest at each board's repository; waits for no session. */
	async turn(looks: readonly HeadsRow[], runs: readonly RunRow[], reviews: readonly ReviewRow[]): Promise<void> {
		const seen = new Map<BoardId, Seen>();
		for (const look of looks) {
			const [snapshot] = (await this.#with.boards.snapshots.one.page({ board: look.board }, 1, this.#ctx)).items;
			if (snapshot === undefined || snapshot.repo !== look.repo) continue;
			const found = { lookedAt: look.since, pulls: factsOf(snapshot, look.heads) };
			seen.set(look.board, { snapshot, found, whole: look.whole });
			await this.#tend(look, found, runs, reviews);
		}
		for (const review of reviews) {
			if (review.over || isClosed(review, seen.get(review.board))) this.#task(review, () => this.#letGo(review));
			else if (isInSlot(review)) this.#task(review, (ctx) => this.#advance(review, seen.get(review.board), ctx));
		}
		// The store decides again, where nothing can come in between.
		const free = REVIEWS_AT_ONCE - reviews.filter(isInSlot).length;
		const queued = reviews
			.filter(({ stage, winding }) => stage === "queued" && !winding)
			.filter((review) => at(review, seen.get(review.board)) !== undefined && this.#tasks.isFree(keyOf(review)))
			.sort((a, b) => a.since - b.since);
		for (const review of queued.slice(0, Math.max(0, free))) {
			const { board, pull } = review;
			const now = seen.get(board);
			this.#task(review, async (ctx) => {
				const begin = { board, pull, turn: uuidv7(), at: at(review, now)! };
				const begun = await this.#with.store.beginReview(begin, this.#ctx);
				if (begun !== null) await this.#advance(begun, now, ctx);
			});
		}
	}

	/** Waits for every task: the loop is over, and their context with it. */
	over(): Promise<void> {
		return this.#tasks.over();
	}

	/** Has the store do what is due for the pull requests of a board's runs, if one of them waits for something. */
	async #tend(
		{ board, repo }: HeadsRow,
		found: Found,
		runs: readonly RunRow[],
		reviews: readonly ReviewRow[],
	): Promise<void> {
		const { store, quietMs } = this.#with;
		const rounds = (await store.rounds.ofBoard.page({ board }, RUNS_MAX, this.#ctx)).items;
		const isDue = runs.some((run) => {
			if (run.board !== board || run.repo !== repo || run.stage !== "pr") return false;
			const facts = found.pulls.find(({ pull }) => pull === run.report?.pull);
			const review = reviews.find((one) => one.board === board && one.pull === run.report?.pull);
			const went = rounds.find(({ issue }) => issue === run.issue) ?? NO_ROUNDS;
			const times = { reportedAt: run.since, lookedAt: found.lookedAt, quietMs };
			return facts !== undefined && nextMove(review, facts, went, times) !== "wait";
		});
		if (isDue) await store.tend({ board, repo, found, quietMs }, this.#ctx);
	}

	#task(review: ReviewRow, work: (ctx: Context) => Promise<void>): void {
		this.#tasks.start(keyOf(review), `the review of ${review.repo}#${review.pull}`, ({ context }) => work(context));
	}

	#step({ board, pull }: ReviewRow, event: ReviewEvent): Promise<boolean> {
		return this.#with.store.reviewStep({ board, pull, event }, this.#ctx);
	}

	/** Ends whatever still goes on for a pull request that is not open any more, or not this board's, and forgets its review. */
	async #letGo(review: ReviewRow): Promise<void> {
		const { board, pull, since } = review;
		if (isInSlot(review)) await this.#putAway(review, "stop");
		await this.#with.store.forgetReview({ board, pull, since }, this.#ctx);
	}

	/** Does the next thing due for a review in a slot. */
	async #advance(review: ReviewRow, seen: Seen | undefined, ctx: Context): Promise<void> {
		const { board, pull, session, turn, winding } = review;
		if (!winding && review.briefedAt === 0) return this.#prepare(review, seen, ctx);
		const standing = await this.#standings.of(session);
		switch (nextStep({ ...review, unreported: winding ? 0 : 1 }, standing, Date.now())) {
			case "wait":
				return;
			case "finish":
				await this.#putAway(review, "archive");
				await this.#step(review, { kind: "wound", turn });
				return;
			case "remind":
				try {
					const text = reviewReminderOf(board, pull);
					await bounded((inner) => this.#with.desk.tell(session, text, `remind:${turn}`, inner), this.#ctx);
				} catch (error) {
					this.#ctx.abortSignal?.throwIfAborted();
					reportError(`issue-crunch: session ${session} could not be reminded`, error, this.#ctx);
					return this.#fail(review, { step: "silent", detail: "" });
				}
				this.#standings.forget(session);
				await this.#step(review, { kind: "reminded", turn });
				return;
			case "retry":
				return this.#retry(review);
			case "fail": {
				const reason = bounded((inner) => this.#with.desk.failure(session, inner), this.#ctx).catch(() => "");
				return this.#fail(review, { step: "agent", detail: await reason });
			}
			case "stall":
				return this.#fail(review, { step: "silent", detail: "" });
		}
	}

	/** Gives a review another session, once its own is stopped. */
	async #retry(review: ReviewRow): Promise<void> {
		await this.#putAway(review, "stop");
		await this.#step(review, { kind: "retry", turn: review.turn, next: uuidv7() });
	}

	async #fail(review: ReviewRow, trouble: ReviewTrouble): Promise<void> {
		await this.#putAway(review, "stop");
		await this.#step(review, { kind: "failed", turn: review.turn, trouble });
	}

	/** Archives a session that is done, or stops one that is given up. Its slot is freed whether or not that works. */
	async #putAway({ session }: Pick<ReviewRow, "session">, how: "archive" | "stop"): Promise<void> {
		if (session === "") return;
		const { desk } = this.#with;
		try {
			await bounded(async (ctx) => {
				if (how === "archive") return desk.archive(session, ctx);
				// Nothing reaches a session that is gone.
				if ((await desk.standing(session, ctx)) !== "gone") await desk.stop(session, ctx);
			}, this.#ctx);
		} catch (error) {
			this.#ctx.abortSignal?.throwIfAborted();
			reportError(`issue-crunch: review session ${session} was left as it is`, error, this.#ctx);
		}
		this.#standings.forget(session);
	}

	/** Brings a review to the point where its session reads, from wherever it is. */
	async #prepare(review: ReviewRow, seen: Seen | undefined, ctx: Context): Promise<void> {
		let trouble: ReviewTrouble | undefined;
		try {
			trouble = await this.#prepared(review, seen, ctx);
		} catch (error) {
			if (error instanceof Superseded || ctx.abortSignal?.aborted === true) return;
			reportError(`issue-crunch: the review of ${review.repo}#${review.pull} did not start`, error, this.#ctx);
			trouble = { step: "session", detail: wordsOf(error) };
		}
		if (trouble === undefined) return;
		// The session it may have by now is stopped with it.
		const now = await this.#now(review);
		if (trouble.step === "session" && now.attempt === 1) await this.#retry(now);
		else await this.#fail(now, trouble);
	}

	/** `review` as it is stored now. */
	async #now(review: ReviewRow): Promise<ReviewRow> {
		const { board, pull } = review;
		const [now] = (await this.#with.store.reviews.one.page({ board, pull }, 1, this.#ctx)).items;
		if (now?.turn !== review.turn) throw new Superseded("the review was ended");
		return now;
	}

	async #prepared(review: ReviewRow, seen: Seen | undefined, ctx: Context): Promise<ReviewTrouble | undefined> {
		const { store, desk, fetcher } = this.#with;
		const { board, pull, repo, by, turn, base } = review;
		const [place] = (await store.places.one.page({ board }, 1, this.#ctx)).items;
		if (place === undefined || place.repo !== repo) return { step: "place", detail: "" };
		const project = await bounded((inner) => desk.projectOf(board, inner), this.#ctx);
		if (project === null) return { step: "project", detail: "" };
		let { session } = review;
		if (session === "") {
			const failed = await this.#bring(review, { place, project, by }, ctx);
			if (failed !== undefined) return failed;
			const [chosen = { review: null, recheck: null }] = (await store.reviewModels.one.page({ board }, 1, this.#ctx))
				.items;
			const offers = await bounded((inner) => desk.offers(project, inner), this.#ctx);
			const model = reviewModel(isRecheck(review, base) ? "recheck" : "review", chosen, offers);
			if (model === null) return { step: "model", detail: "" };
			const { machine, repository } = place.workplace;
			// The fetch and the models may have taken a while.
			if (!(await fetcher.machines.mayUse(by, { board, project, machine }, this.#ctx)))
				return { step: "queuer", detail: "" };
			const at = { machine, folder: repository };
			// The name makes one session of it, however often it is asked for.
			const name = `Review #${pull} (${turn})`;
			const asked = { project, person: by, name, model, at, once: true } as const;
			const made = await bounded((inner) => desk.open(asked, inner), this.#ctx);
			// Stored before anything else: from here on a restart goes on with this session, not with another.
			if (!(await this.#step(review, { kind: "opened", turn, session: made }))) {
				await this.#putAway({ session: made }, "archive");
				throw new Superseded("the review was ended");
			}
			session = made;
		}
		await this.#brief(review, session, seen);
		return undefined;
	}

	/** Fetches the commit to look at. A connection that drops for a moment fails no review. */
	async #bring(
		{ pull, head, base }: ReviewRow,
		whose: Pick<Parameters<typeof bringPull>[1], "place" | "project" | "by">,
		ctx: Context,
	): Promise<ReviewTrouble | undefined> {
		const { fetcher } = this.#with;
		for (let left = TRIES; ; left -= 1) {
			try {
				return await bringPull(fetcher, { ...whose, pull, at: { head, base } }, ctx);
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				if (error instanceof NotAllowed) return { step: error.who, detail: "" };
				if (left === 1) return { step: "machine", detail: wordsOf(error) };
			}
			await sleep(fetcher.pauseMs, ctx);
		}
	}

	/** Tells `session` what `review` is about, once it can no longer write files. */
	async #brief(review: ReviewRow, session: SessionId, seen: Seen | undefined): Promise<void> {
		const { store, desk } = this.#with;
		const { board, repo, pull, head, base, turn, report, answers } = review;
		const known = seen?.snapshot.pulls.find(({ number }) => number === pull);
		const [run] = (await store.runs.one.page({ board, issue: review.issue }, 1, this.#ctx)).items;
		const issues = known?.issues ?? (review.issue === 0 ? [] : [review.issue]);
		const parents = issues.map((issue) => seen?.snapshot.issues.find(({ number }) => number === issue)?.parent);
		const claims = { checked: run?.report?.checked ?? "", toCheck: run?.report?.toCheck ?? "" };
		const text = reviewBriefOf({
			board,
			repo,
			pull,
			issues,
			epic: parents.find((parent) => parent !== undefined),
			base,
			head,
			noChecks: known?.checks === "none",
			...(run === undefined ? {} : { author: { worktree: run.tree === "none" ? "" : run.worktree, claims } }),
			...(report === null ? {} : { earlier: { report, answers } }),
			recheck: isRecheck(review, base),
		});
		await bounded((ctx) => desk.disarm(session, ctx), this.#ctx);
		await bounded((ctx) => desk.tell(session, text, `brief:${turn}`, ctx), this.#ctx);
		await this.#step(review, { kind: "briefed", turn });
		await bounded((ctx) => desk.rename(session, `Review #${pull}`, ctx), this.#ctx).catch((error: unknown) =>
			// It works as well under its first name.
			reportError(`issue-crunch: session ${session} kept its first name`, error, this.#ctx),
		);
	}
}

/**
 * The commit and branch a queued review looks at: the pull request as the newest look found it, or as it was when it was
 * asked for, if that look began before.
 */
function at({ pull, since, head, base }: ReviewRow, seen: Seen | undefined): At | undefined {
	const facts = seen?.found.pulls.find((one) => one.pull === pull);
	if (seen !== undefined && seen.found.lookedAt < since) return { head, base };
	return facts === undefined ? undefined : { head: facts.head, base: facts.base };
}

/** Whether a look begun since `review` came to its stage shows that its pull request is not open any more. */
function isClosed({ pull, since, repo }: ReviewRow, seen: Seen | undefined): boolean {
	if (seen === undefined || !seen.whole || seen.snapshot.repo !== repo || seen.found.lookedAt <= since) return false;
	return !seen.found.pulls.some((one) => one.pull === pull);
}

function keyOf({ board, pull }: Pick<ReviewRow, "board" | "pull">): string {
	return `${board} ${pull}`;
}
