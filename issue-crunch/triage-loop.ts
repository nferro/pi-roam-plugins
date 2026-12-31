// Triage at work: one loop on the server that gives each batch a session, two at most on the whole Pi, tells it what to
// do and follows it to its end. What each session's state leads to is `steps.ts`'s to say, and every step is stored
// before the next, so after a restart the loop goes on from what the store says.
import {
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { SESSIONS_AT_ONCE } from "./batches.ts";
import type { Desk, DeskOf } from "./desk.ts";
import { changed } from "./looks.ts";
import { otherModel, triageModel } from "./models.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { bounded, Standings } from "./standings.ts";
import { nextStep } from "./steps.ts";
import { BoardStore } from "./store.ts";
import { briefOf, reminderOf } from "./triage-brief.ts";
import { BATCHES_MAX, type Batch, NO_SESSION, type Outcome, TriageStore } from "./triage-store.ts";

/** How often a session is looked at, and how long its run must be over before that counts: its last report is late. */
export type Pace = { readonly everyMs: number; readonly settleMs: number };
export const PACE: Pace = { everyMs: 4_000, settleMs: 3_000 };

/** Starts the loop on `host`, with the sessions `deskOf` gives it. */
export function serveTriageLoop(host: FacetHost<PiRoamPrincipal>, deskOf: DeskOf, pace: Pace): void {
	contribute(host, issueCrunchPlugin.id("triage-loop"), (self) => {
		const store = self.get(TriageStore, {});
		const boards = self.get(BoardStore, {});
		const desk = deskOf(self);
		const batches = self.liveQuery(store.batches.all, {}, { first: BATCHES_MAX });
		self.onLive(async (ctx) => {
			const triage = new Triage(store, boards, desk, pace.settleMs, ctx);
			while (ctx.abortSignal?.aborted !== true) {
				const seen = batches.value;
				// Read as stored now: what is shown may be a commit behind, and a batch must not start twice.
				const rows = (await store.batches.all.page({}, BATCHES_MAX, ctx)).items;
				const running = rows.filter((row) => row.running);
				for (const batch of running) await triage.advance(batch);
				const next = rows.find((row) => !row.running);
				if (next !== undefined && running.length < SESSIONS_AT_ONCE) await triage.start(next);
				await changed(batches, seen, rows.length === 0 ? Number.POSITIVE_INFINITY : pace.everyMs, ctx);
			}
		});
	});
}

/** The loop's hands: what it does with one batch. A step cut short by the server's end is done again by the next one. */
class Triage {
	readonly #store: Reference<typeof TriageStore>;
	readonly #boards: Reference<typeof BoardStore>;
	readonly #desk: Desk;
	readonly #standings: Standings;
	readonly #ctx: Context;

	constructor(
		store: Reference<typeof TriageStore>,
		boards: Reference<typeof BoardStore>,
		desk: Desk,
		settleMs: number,
		ctx: Context,
	) {
		this.#store = store;
		this.#boards = boards;
		this.#desk = desk;
		this.#standings = new Standings(desk, settleMs, ctx);
		this.#ctx = ctx;
	}

	/** Takes `batch` from the queue and gives it a session. */
	async start(batch: Batch): Promise<void> {
		await this.#store.begin({ batch: batch.batch }, this.#ctx);
		await this.#open(batch);
	}

	/** Does the next thing due for a running batch. */
	async advance(batch: Batch): Promise<void> {
		// The server ended while it was being started.
		if (batch.session === "") return this.#open(batch);
		if (batch.briefedAt === 0) return this.#brief(batch, batch.session);
		const unreported = await this.#unreported(batch);
		const standing = await this.#standings.of(batch.session);
		const step = nextStep({ ...batch, unreported: unreported.length }, standing, Date.now());
		switch (step) {
			case "wait":
				return;
			case "remind":
				return this.#try(batch, "stalled", async (ctx) => {
					const text = reminderOf(batch.board, unreported);
					await this.#desk.tell(batch.session, text, `remind:${batch.batch}`, ctx);
					await this.#store.reminded({ batch: batch.batch }, ctx);
				});
			case "finish":
				return this.#end(batch, "finished");
			case "retry":
				return this.#end(batch, "retry");
			case "fail":
				return this.#end(batch, "failed");
			case "stall":
				// Nothing reaches a session that is gone: only its batch is left to end.
				return this.#end(standing === "gone" ? { ...batch, session: NO_SESSION } : batch, "stalled");
		}
	}

	#unreported({ batch }: Batch): Promise<number[]> {
		return this.#store.unreported({ batch }, this.#ctx);
	}

	/** Makes `batch`'s session on the model whose turn it is, then briefs it. */
	async #open(batch: Batch): Promise<void> {
		const { board, by, look, attempt, before } = batch;
		const issues = await this.#unreported(batch);
		// Closed, or the board gone, while it waited.
		if (issues.length === 0) return this.#end(batch, "finished");
		let session: SessionId | undefined;
		await this.#try(batch, failureOf(batch), async (ctx) => {
			const project = await this.#desk.projectOf(board, ctx);
			if (project === null) throw new Error("the board lives in no project");
			if (!(await this.#desk.mayStart(by, project, ctx))) throw new Error("who asked is no Editor there any more");
			const [chosen = { first: null, second: null }] = (await this.#store.models.one.page({ board }, 1, ctx)).items;
			const offers = await this.#desk.offers(project, ctx);
			const model =
				look === "first" && attempt === 1 ? triageModel(chosen, offers) : otherModel(chosen, offers, before);
			const name = `${look === "first" ? "Triage" : "Second look"} ${issues.map((issue) => `#${issue}`).join(", ")}`;
			const made = await this.#desk.open({ project, person: by, name, model }, ctx);
			// Stored before anything else: from here on a restart goes on with this session, not with another.
			await this.#store.opened({ batch: batch.batch, session: made, judge: model?.model ?? "" }, this.#ctx);
			session = made;
		});
		if (session !== undefined) await this.#brief(batch, session);
	}

	/** Tells `session` what `batch` is about, once it can no longer write files. */
	async #brief(batch: Batch, session: SessionId): Promise<void> {
		const { board, repo, look } = batch;
		await this.#try({ ...batch, session }, failureOf(batch), async (ctx) => {
			await this.#desk.disarm(session, ctx);
			const [snapshot] = (await this.#boards.snapshots.one.page({ board }, 1, ctx)).items;
			const issues = await this.#unreported(batch);
			const claims = look === "first" ? undefined : await this.#store.claims({ batch: batch.batch }, ctx);
			const defaultBranch = snapshot?.defaultBranch ?? "main";
			const [frozen = false] = (await this.#boards.freezes.one.page({ board }, 1, ctx)).items;
			const parents = new Map(snapshot?.issues.map(({ number, parent }) => [number, parent]));
			const picked = issues.map((number) => ({ number, parent: parents.get(number) }));
			const text = briefOf({ board, repo, defaultBranch, frozen, issues: picked, claims });
			await this.#desk.tell(session, text, `brief:${batch.batch}`, ctx);
			await this.#store.briefed({ batch: batch.batch }, ctx);
		});
	}

	/** Runs `step` of `batch` within its time; one that fails ends the batch by `outcome`. */
	async #try(batch: Batch, outcome: Outcome, step: (ctx: Context) => Promise<void>): Promise<void> {
		try {
			await bounded(step, this.#ctx);
		} catch (error) {
			if (this.#ctx.abortSignal?.aborted === true) return;
			reportError(`issue-crunch: a triage session for ${batch.repo} could not go on`, error, this.#ctx);
			await this.#end(batch, outcome);
		}
	}

	/** Ends `batch`: its session archived once finished, else stopped and left for a person to look at. */
	async #end(batch: Batch, outcome: Outcome): Promise<void> {
		const { session } = batch;
		if (session !== "") {
			try {
				await bounded(
					(ctx) => (outcome === "finished" ? this.#desk.archive(session, ctx) : this.#desk.stop(session, ctx)),
					this.#ctx,
				);
			} catch (error) {
				if (this.#ctx.abortSignal?.aborted === true) return;
				// The verdicts count all the same.
				reportError(`issue-crunch: triage session ${session} was left as it is`, error, this.#ctx);
			}
			this.#standings.forget(session);
		}
		await this.#store.over({ batch: batch.batch, outcome }, this.#ctx);
	}
}

/** What becomes of `batch` when its session fails: another try, or the end of it. */
function failureOf({ attempt }: Batch): Outcome {
	return attempt === 1 ? "retry" : "failed";
}
