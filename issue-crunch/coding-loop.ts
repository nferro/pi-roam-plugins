// Coding agents at work: one loop on the server that gives the queued issues their slots, makes each a worktree and a
// session, and follows it to its report. What may follow what is `runs.ts`'s to say, and every step is stored before the
// next, so after a restart the loop goes on from what the store says. Each run is worked on by one task at a time, beside
// the others: a setup script may take minutes.
import {
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	sleep,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { baseOf, branchOf } from "./branches.ts";
import { answerText, codingBriefOf, codingReminderOf, goOnText } from "./coding-brief.ts";
import { CodingStore, PLACES_MAX, type PlaceRow, RUNS_MAX, type RunRow, type Turn } from "./coding-store.ts";
import type { BoardId, Snapshot, Trouble } from "./contract.ts";
import type { Desk, DeskOf } from "./desk.ts";
import { isFrozen } from "./freeze.ts";
import { PAUSE_MS, TRIES } from "./git.ts";
import { type GitHub, GitHubFailed, type Look, lookAt } from "./github.ts";
import { changed } from "./looks.ts";
import { commandsFor, type Machines, type MachinesOf, NotAllowed } from "./machine.ts";
import { codingModel } from "./models.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { returnText } from "./return-text.ts";
import { factsOf, REVIEWS_MAX } from "./review-store.ts";
import { nextRunStep } from "./run-steps.ts";
import { canWake, IN_SLOT, isReturn, type LeftWhy, NO_SESSION, type RunEvent } from "./runs.ts";
import { keptOf } from "./sections.ts";
import { bounded, Standings, wordsOf } from "./standings.ts";
import { isOpen, notStartable } from "./startable.ts";
import { BoardStore } from "./store.ts";
import { Superseded, type Task, Tasks } from "./tasks.ts";
import type { Pace } from "./triage-loop.ts";
import { ISSUES_MAX, TriageStore, withOwn } from "./triage-store.ts";
import type { Turns } from "./turns.ts";
import { makeWorktree } from "./worktree.ts";

/** How long after a failure a session is told to go on, and GitHub asked again: a hiccup is over by then. */
export const RETRY_MS = 60_000;

/** What the loop works with. `retryMs`: `RETRY_MS`, but in tests. */
export type CodingParts = {
	readonly github: GitHub;
	readonly deskOf: DeskOf;
	readonly machinesOf: MachinesOf;
	readonly pace: Pace;
	readonly retryMs: number;
	/** Of all boards, by machine and clone, and shared with the reviews: two fetches at once in one clone fail each other. */
	readonly fetches: Turns;
};

/** Starts the loop on `host`. */
export function serveCodingLoop(
	host: FacetHost<PiRoamPrincipal>,
	{ github, deskOf, machinesOf, pace, retryMs, fetches }: CodingParts,
): void {
	contribute(host, issueCrunchPlugin.id("coding-loop"), (self) => {
		const store = self.get(CodingStore, {});
		const boards = self.get(BoardStore, {});
		const triage = self.get(TriageStore, {});
		const desk = deskOf(self);
		const machines = machinesOf(self);
		// A queue that is resumed, or a place that is set, starts runs as a new one does.
		const news = self.derive(
			[
				self.liveQuery(store.runs.all, {}, { first: RUNS_MAX }),
				self.liveQuery(store.places.all, {}, { first: PLACES_MAX }),
			],
			([runs, places]) => ({ runs: runs.rows, places: places.rows }),
		);
		self.onLive(async (ctx) => {
			const coding = new Coding(
				{ store, boards, triage, github, desk, machines, settleMs: pace.settleMs, retryMs, fetches },
				ctx,
			);
			try {
				while (ctx.abortSignal?.aborted !== true) {
					const seen = news.value;
					const read = coding.reading();
					// Read as stored now: what is shown may be a commit behind.
					const rows = (await store.runs.all.page({}, RUNS_MAX, ctx)).items;
					const places = (await store.places.all.page({}, PLACES_MAX, ctx)).items;
					coding.turn(rows, places, read);
					const due = rows.some(({ stage, halt }) => halt || (stage !== "pr" && stage !== "stopped"));
					await changed(news, seen, due ? pace.everyMs : Number.POSITIVE_INFINITY, ctx);
				}
			} finally {
				// The next loop finds nobody else at work.
				await coding.over();
			}
		});
	});
}

type Stores = {
	readonly store: Reference<typeof CodingStore>;
	readonly boards: Reference<typeof BoardStore>;
	readonly triage: Reference<typeof TriageStore>;
	readonly github: GitHub;
	readonly desk: Desk;
	readonly machines: Machines;
	readonly settleMs: number;
	readonly retryMs: number;
	readonly fetches: Turns;
};

/**
 * A start being prepared, and the last read of the store that may not show it yet: a later one that shows another ends its
 * task.
 */
type Preparing = { readonly turn: string; readonly read: number; readonly task: Task };

/** The loop's hands: what it does with one run. */
class Coding {
	readonly #with: Stores;
	readonly #standings: Standings;
	readonly #ctx: Context;
	readonly #tasks: Tasks;
	/** The runs being prepared, by their keys. */
	readonly #preparing = new Map<string, Preparing>();
	/** The boards whose next issue is being looked at. */
	readonly #starting = new Set<BoardId>();
	/** When GitHub, which could not be asked about a board's next issue, is asked again. */
	readonly #askAgain = new Map<BoardId, number>();
	/** How many reads of the store were begun. */
	#reads = 0;

	constructor(stores: Stores, ctx: Context) {
		this.#with = stores;
		this.#standings = new Standings(stores.desk, stores.settleMs, ctx);
		this.#tasks = new Tasks(ctx, stores.retryMs);
		this.#ctx = ctx;
	}

	/** Announces a read of the store; answers its number, for `turn`. */
	reading(): number {
		this.#reads += 1;
		return this.#reads;
	}

	/** Gives each run what is due for it, and each board's queue its next start, by read `read`; waits for none of them. */
	turn(runs: readonly RunRow[], places: readonly PlaceRow[], read: number): void {
		const now = new Map(runs.map((run) => [keyOf(run), run]));
		for (const [key, { turn, read: begun, task }] of this.#preparing) {
			if (read <= begun) continue;
			const run = now.get(key);
			if (run?.stage !== "preparing" || run.turn !== turn) task.cancel(new Superseded("the run was ended"));
		}
		for (const run of runs) {
			if (run.halt) this.#task(run, () => this.#halt(run));
			else if (run.stage === "preparing") this.#task(run, (task) => this.#prepare(run, task));
			else if (run.stage === "working") this.#task(run, () => this.#follow(run));
			else if (canWake(run)) this.#task(run, () => this.#listen(run));
		}
		for (const place of places) {
			const { board, paused } = place;
			if (paused !== 0 || this.#starting.has(board) || (this.#askAgain.get(board) ?? 0) > Date.now()) continue;
			const next = runs
				.filter((run) => run.board === board && run.repo === place.repo && run.stage === "queued" && !run.halt)
				.filter((run) => this.#tasks.isFree(keyOf(run)))
				.sort((a, b) => a.place - b.place)[0];
			const busy = runs.filter((run) => run.board === board && IN_SLOT.has(run.stage));
			// The store decides again, where nothing can come in between.
			if (next === undefined || busy.length >= place.workplace.atOnce) continue;
			this.#starting.add(board);
			this.#task(next, async (task) => {
				const begun = await this.#begin(next).finally(() => this.#starting.delete(board));
				if (begun !== null) await this.#prepare(begun, task);
			});
		}
	}

	/** Waits for every task: the loop is over, and their context with it. */
	over(): Promise<void> {
		return this.#tasks.over();
	}

	/** Runs `work` as the one task of `run`; with one under way, that goes on and the next turn sees what it left. */
	#task(run: RunRow, work: (task: Task) => Promise<void>): void {
		this.#tasks.start(keyOf(run), `${run.repo}#${run.issue}`, work);
	}

	#step(run: RunRow, event: RunEvent): Promise<boolean> {
		return this.#with.store.step({ board: run.board, issue: run.issue, event }, this.#ctx);
	}

	/** Looks at GitHub once more, then takes `run` from the queue: into a slot, answered as it then is, or out with why. */
	async #begin(run: RunRow): Promise<RunRow | null> {
		const { store, github, retryMs } = this.#with;
		const { board, issue, repo } = run;
		let look: Look;
		try {
			look = await bounded((ctx) => lookAt(repo, github, ctx), this.#ctx);
		} catch (error) {
			this.#ctx.abortSignal?.throwIfAborted();
			// The board says itself that GitHub can't be read: the queue waits for it.
			this.#askAgain.set(board, Date.now() + retryMs);
			if (!(error instanceof GitHubFailed))
				reportError(`issue-crunch: the look at ${repo} failed`, error, this.#ctx);
			return null;
		}
		const { snapshot, whole } = look;
		const back = run.resume && isReturn(run) ? run.report?.pull : undefined;
		if (back !== undefined && whole && !snapshot.pulls.some(({ number }) => number === back)) {
			// Merged or closed while it waited here: there is nothing to go on with.
			await this.#step(run, { kind: "leave" });
			return null;
		}
		const why = await this.#whyNot(run, snapshot);
		if (why !== undefined) {
			await store.leave({ board, issue, why }, this.#ctx);
			return null;
		}
		const { title = "", parent: epic = 0 } = snapshot.issues.find(({ number }) => number === issue) ?? {};
		const plan = { epic, base: baseOf(snapshot, issue), branch: branchOf(issue, title) };
		return store.begin({ board, issue, turn: uuidv7() as Turn, ...plan }, this.#ctx);
	}

	/** Why `run` can't start any more. One that goes on, with what its agent has to hear, only needs its issue to be open. */
	async #whyNot({ board, issue, resume, answer }: RunRow, snapshot: Snapshot): Promise<LeftWhy | undefined> {
		if (resume || answer !== "") return isOpen(snapshot, issue) ? undefined : "closed";
		const { triage } = this.#with;
		const triaged = (await triage.issues.ofBoard.page({ board }, ISSUES_MAX, this.#ctx)).items;
		const owns = (await triage.owns.ofBoard.page({ board }, ISSUES_MAX, this.#ctx)).items;
		return notStartable(snapshot, keptOf(triaged.map((one) => withOwn(one.triaged, owns))), issue);
	}

	/** Brings a run in a slot to the point where its agent works, from wherever it is. */
	async #prepare(run: RunRow, task: Task): Promise<void> {
		this.#preparing.set(keyOf(run), { turn: run.turn, read: this.#reads, task });
		let trouble: Trouble | undefined;
		try {
			trouble = await this.#prepared(run, task.context);
		} catch (error) {
			if (error instanceof Superseded || task.context.abortSignal?.aborted === true) return;
			reportError(`issue-crunch: ${run.repo}#${run.issue} could not be prepared`, error, this.#ctx);
			trouble = { step: "session", detail: wordsOf(error) };
		} finally {
			this.#preparing.delete(keyOf(run));
		}
		if (trouble !== undefined) await this.#step(run, { kind: "unprepared", turn: run.turn, trouble });
	}

	/** `context`: ends the setup on the machine as soon as a person ends the run. */
	async #prepared(run: RunRow, context: Context): Promise<Trouble | undefined> {
		const { store, desk, machines } = this.#with;
		const { board, turn, machine } = run;
		const [place] = (await store.places.one.page({ board }, 1, this.#ctx)).items;
		const project = await bounded((ctx) => desk.projectOf(board, ctx), this.#ctx);
		// Without its place the run is gone as well.
		if (place === undefined) throw new Superseded("the board forgot where to work");
		if (project === null) return { step: "project", detail: "" };
		const site = { board, project, machine };
		const pauseMs = Math.min(PAUSE_MS, this.#with.retryMs);
		// How far it is now, and on which branch: a second try goes on from there.
		let { tree, branch } = run;
		const worktree = () =>
			makeWorktree(
				{
					issue: run.issue,
					place: { ...run, tree, branch },
					script: place.workplace.setup,
					commands: commandsFor(machines, site, { queuer: run.by, setter: place.by }),
					claim: async (as) => {
						const claimed = await store.claim({ board, issue: run.issue, turn, branch: as }, this.#ctx);
						if (claimed.kind === "ended") throw new Superseded("the run was ended");
						if (claimed.by !== undefined) return desk.nameOf(claimed.by, this.#ctx);
						tree = "claimed";
						branch = as;
						return undefined;
					},
					mark: async (to) => {
						if (!(await this.#step(run, { kind: "tree", turn, tree: to })))
							throw new Superseded("the run was ended");
						tree = to;
					},
					fetches: this.#with.fetches,
					pauseMs,
					ended: context,
				},
				this.#ctx,
			);
		// A person's answer is not held up by a connection that drops for a moment.
		for (let left = run.resume ? TRIES : 1; ; left -= 1) {
			try {
				const trouble = await worktree();
				if (trouble !== undefined) return trouble;
				break;
			} catch (error) {
				if (error instanceof Superseded || context.abortSignal?.aborted === true) throw error;
				if (error instanceof NotAllowed) return { step: error.who, detail: "" };
				if (left === 1) return { step: "machine", detail: wordsOf(error) };
			}
			await sleep(pauseMs, context);
		}
		// The setup may have taken long.
		if (!(await machines.mayUse(run.by, site, this.#ctx))) return { step: "queuer", detail: "" };
		if (run.resume) {
			// Its worktree was looked at first: the agent goes on in that folder, and must find its own work there.
			const { session } = run;
			if (session !== "" && (await bounded((ctx) => desk.standing(session, ctx), this.#ctx)) !== "gone") {
				const text = isReturn(run) ? run.answer : answerText(board, run.issue, run.answer);
				await this.#tell(run, run.session, text, `answer:${turn}`);
				return undefined;
			}
			if (!(await this.#step(run, { kind: "lost", turn }))) throw new Superseded("the run was ended");
		}
		return this.#open({ ...run, branch }, place, project);
	}

	/** Gives `run`, whose worktree is ready, its session, and that its brief. */
	async #open(run: RunRow, place: PlaceRow, project: WorkspaceId): Promise<Trouble | undefined> {
		const { desk } = this.#with;
		const { issue, turn, by, machine, worktree } = run;
		// Made by this start already, before the server ended.
		let session = run.resume ? NO_SESSION : run.session;
		if (session === "") {
			const offers = await bounded((ctx) => desk.offers(project, ctx), this.#ctx);
			const model = codingModel(place.workplace.model, offers);
			if (model === null) return { step: "model", detail: "" };
			try {
				const at = { machine, folder: worktree };
				const asked = { project, person: by, name: `Build #${issue} (${turn})`, model, at, once: true } as const;
				session = await bounded((ctx) => desk.open(asked, ctx), this.#ctx);
			} catch (error) {
				this.#ctx.abortSignal?.throwIfAborted();
				return { step: "session", detail: wordsOf(error) };
			}
			const made = session;
			// Stored before anything else: from here on a restart goes on with this session, not with another.
			if (!(await this.#step(run, { kind: "opened", turn, session: made }))) {
				await bounded((ctx) => desk.archive(made, ctx), this.#ctx);
				throw new Superseded("the run was ended");
			}
		}
		const known = session;
		await bounded((ctx) => desk.rename(known, `Build #${issue}`, ctx), this.#ctx).catch((error: unknown) =>
			// It works as well under its first name.
			reportError(`issue-crunch: session ${known} kept its first name`, error, this.#ctx),
		);
		await this.#tell(run, known, await this.#brief(run, place), `brief:${turn}`);
		return undefined;
	}

	/** Tells `session` what this start is for, and only then counts the run as working. */
	async #tell(run: RunRow, session: RunRow["session"], text: string, id: string): Promise<void> {
		await bounded((ctx) => this.#with.desk.tell(session, text, id, ctx), this.#ctx);
		this.#standings.forget(session);
		await this.#step(run, { kind: "told", turn: run.turn });
	}

	async #brief(run: RunRow, { workplace }: PlaceRow): Promise<string> {
		const { board, repo, issue, epic, worktree, branch, base, report, answer } = run;
		const [snapshot] = (await this.#with.boards.snapshots.one.page({ board }, 1, this.#ctx)).items;
		const returned = isReturn(run) && answer !== "" ? answer : await this.#stillBack(run, snapshot);
		const [frozen = false] = (await this.#with.boards.freezes.one.page({ board }, 1, this.#ctx)).items;
		return codingBriefOf({
			board,
			repo,
			issue,
			epic: epic === 0 ? undefined : epic,
			worktree,
			branch,
			base,
			frozen: isFrozen(base, snapshot?.defaultBranch ?? "", frozen),
			checks: workplace.checks,
			notes: workplace.notes,
			earlier: run.worked,
			...(answer === "" || isReturn(run)
				? {}
				: { answered: { asked: report?.question ?? report?.blocker ?? "", answer } }),
			...(returned === undefined ? {} : { returned }),
		});
	}

	/**
	 * What the pull request of `run` came back for and still is, told anew: the session that heard it is gone, as when it asked
	 * a person something meanwhile. `undefined`: nothing.
	 */
	async #stillBack({ board, repo, issue }: RunRow, snapshot: Snapshot | undefined): Promise<string | undefined> {
		const { store, boards } = this.#with;
		const [look] = (await boards.heads.one.page({ board }, 1, this.#ctx)).items;
		if (snapshot === undefined || look === undefined || snapshot.repo !== repo || look.repo !== repo)
			return undefined;
		const facts = new Map(factsOf(snapshot, look.heads).map((one) => [one.pull, one]));
		const reviews = (await store.reviews.ofBoard.page({ board }, REVIEWS_MAX, this.#ctx)).items;
		for (const review of reviews) {
			const { pull, returned: why } = review;
			const now = facts.get(pull);
			if (review.issue !== issue || review.over || why === "" || now === undefined) continue;
			return returnText({ board, repo, issue, pull, why, facts: now, review, note: "" });
		}
		return undefined;
	}

	/** Does the next thing due for a run whose agent works. */
	async #follow(run: RunRow): Promise<void> {
		const { board, issue, session } = run;
		const standing = await this.#standings.of(session);
		if (standing === "busy") return;
		const [snapshot] = (await this.#with.boards.snapshots.one.page({ board }, 1, this.#ctx)).items;
		const open = snapshot === undefined || isOpen(snapshot, issue);
		const heldMs = this.#standings.heldMs(session);
		switch (nextRunStep(run, standing, heldMs, open, this.#with.retryMs)) {
			case "wait":
				return;
			case "remind": {
				if (!(await this.#nudge(run, codingReminderOf(board, issue), "remind")))
					return this.#end(run, { kind: "stalled" });
				await this.#step(run, { kind: "reminded" });
				return;
			}
			case "retry": {
				if (!(await this.#nudge(run, goOnText(issue), "retry"))) return this.#fail(run);
				await this.#step(run, { kind: "retried" });
				return;
			}
			case "fail":
				return this.#fail(run);
			case "stall":
				return this.#end(run, { kind: "stalled" });
			case "ask":
				return this.#end(run, { kind: "unsettled" });
			case "drop":
				return this.#end(run, { kind: "closed", atRest: true });
		}
	}

	/** Tells a session that stopped to go on; `false`: it could not be told. The same nudge is placed once. */
	async #nudge(run: RunRow, text: string, what: string): Promise<boolean> {
		try {
			const id = `${what}:${run.turn}:${run.since}`;
			await bounded((ctx) => this.#with.desk.tell(run.session, text, id, ctx), this.#ctx);
			this.#standings.forget(run.session);
			return true;
		} catch (error) {
			this.#ctx.abortSignal?.throwIfAborted();
			reportError(`issue-crunch: session ${run.session} could not be told to go on`, error, this.#ctx);
			return false;
		}
	}

	async #fail(run: RunRow): Promise<void> {
		const detail = await bounded((ctx) => this.#with.desk.failure(run.session, ctx), this.#ctx).catch(() => "");
		await this.#end(run, { kind: "failed", trouble: { step: "agent", detail } });
	}

	async #end(run: RunRow, event: RunEvent): Promise<void> {
		this.#standings.forget(run.session);
		await this.#step(run, event);
	}

	/**
	 * Watches the session of a run at rest. Once it was quiet, work in it is someone talking to it; until then, it is the
	 * session's own last words, however long those take.
	 */
	async #listen(run: RunRow): Promise<void> {
		const busy = await bounded((ctx) => this.#with.desk.busy(run.session, ctx), this.#ctx);
		if (!run.quiet && !busy) await this.#step(run, { kind: "rested" });
		else if (run.quiet && busy) await this.#step(run, { kind: "woke" });
	}

	/** Stops the session of a run that a person ended or queued again. Tried again until it is. */
	async #halt(run: RunRow): Promise<void> {
		const { desk } = this.#with;
		await bounded(async (ctx) => {
			if ((await desk.standing(run.session, ctx)) !== "gone") await desk.stop(run.session, ctx);
		}, this.#ctx);
		this.#standings.forget(run.session);
		await this.#step(run, { kind: "halted" });
	}
}

function keyOf({ board, issue }: Pick<RunRow, "board" | "issue">): string {
	return `${board} ${issue}`;
}
