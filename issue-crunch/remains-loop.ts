// Clean-up at work: one loop on the server that asks GitHub what became of a run's pull request once that is not open any more,
// looks at what the run left on its machine, and removes that when nothing speaks against it or a person pressed. What may go is
// `keep-rules.ts`'s to say, when something is due `clean-ups.ts`'s. Each step is stored before it is begun, and each begins with
// what is really there, so after a restart the loop goes on from that. In doubt it keeps.
import {
	type Context,
	contribute,
	epochOf,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
} from "@earendil-works/pi-roam/v1";
import { type CleanEvent, type CleanStage, dueAt, isUnderWay, PRESS_LATE_MS, type Press } from "./clean-ups.ts";
import { CodingStore, PLACES_MAX, RUNS_MAX } from "./coding-store.ts";
import type { BoardId, Snapshot } from "./contract.ts";
import type { Desk, DeskOf } from "./desk.ts";
import { endOf, gitWith, PAUSE_MS } from "./git.ts";
import { type GitHub, GitHubFailed, pullAt } from "./github.ts";
import { barsOf, because, type Commits, type Folder, lacksFiles, pullWhy, type Why, whyKeep } from "./keep-rules.ts";
import { BOARDS_MAX, changed } from "./looks.ts";
import { type Commands, commandsFor, type Machines, type MachinesOf, NotAllowed } from "./machine.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { type Item, itemsOf, keyOf, sessionsOf, stateOf } from "./remains.ts";
import {
	branchCommit,
	commitOf,
	commitsBeside,
	folderOf,
	isUsed,
	type Looking,
	lossAt,
	printOf,
	Unsure,
	whyHalfway,
} from "./remains-look.ts";
import { REMAINS_MAX, type Stepped } from "./remains-store.ts";
import { deleteBranch, isNamedByRun, removeWorktree } from "./removal.ts";
import { REVIEWS_MAX } from "./review-store.ts";
import { isInSlot, isUnderWay as isReviewing } from "./reviews.ts";
import { bounded, wordsOf } from "./standings.ts";
import { isOpen } from "./startable.ts";
import { BoardStore, type HeadsRow } from "./store.ts";
import { Superseded, Tasks } from "./tasks.ts";
import type { Turns } from "./turns.ts";
import { cloneAt } from "./whose.ts";

/** GitHub said that a pull request is still open, though the board's look lacks it, or could not be asked. */
const ASK_AGAIN_MS = 60 * 60_000;

/** The shortest and the longest wait between two turns. */
const TURN_MS = 4_000;
const DAY_MS = 24 * 60 * 60_000;

/** What the loop works with. `retryMs`: `RETRY_MS`, but in tests. `fetches`: shared with all that works in a clone. */
export type RemainsParts = {
	readonly github: GitHub;
	readonly deskOf: DeskOf;
	readonly machinesOf: MachinesOf;
	readonly retryMs: number;
	readonly fetches: Turns;
};

/** Starts the loop on `host`. */
export function serveRemainsLoop(
	host: FacetHost<PiRoamPrincipal>,
	{ github, deskOf, machinesOf, retryMs, fetches }: RemainsParts,
): void {
	contribute(host, issueCrunchPlugin.id("remains-loop"), (self) => {
		const store = self.get(CodingStore, {});
		const boards = self.get(BoardStore, {});
		const stores = { store, boards, github, desk: deskOf(self), machines: machinesOf(self), fetches };
		// A look at GitHub, a run that came to rest, and a person's press all may make something due.
		const news = self.derive(
			[
				self.liveQuery(store.runs.all, {}, { first: RUNS_MAX }),
				self.liveQuery(store.orphans.all, {}, { first: REMAINS_MAX }),
				self.liveQuery(store.cleanUps.all, {}, { first: REMAINS_MAX }),
				self.liveQuery(boards.heads.all, {}, { first: BOARDS_MAX }),
			],
			([runs, orphans, cleanUps, heads]) => [runs.rows, orphans.rows, cleanUps.rows, heads.rows],
		);
		self.onLive(async (ctx) => {
			const times = { pauseMs: Math.min(PAUSE_MS, retryMs), turnMs: Math.min(TURN_MS, retryMs) };
			const cleaning = new Cleaning({ ...stores, ...times }, retryMs, ctx);
			try {
				while (ctx.abortSignal?.aborted !== true) {
					const seen = news.value;
					const next = await cleaning.turn();
					await changed(news, seen, Math.min(next - Date.now(), DAY_MS), ctx);
				}
			} finally {
				// The next loop finds nobody else at work.
				await cleaning.over();
			}
		});
	});
}

type Parts = {
	readonly store: Reference<typeof CodingStore>;
	readonly boards: Reference<typeof BoardStore>;
	readonly github: GitHub;
	readonly desk: Desk;
	readonly machines: Machines;
	readonly fetches: Turns;
	readonly pauseMs: number;
	readonly turnMs: number;
};

/** What a board's newest look at GitHub found. */
type Seen = { readonly look: HeadsRow; readonly snapshot: Snapshot };

/**
 * One try at an item. `begun`: git may have been told to remove something of it already, so nobody knows that it is whole.
 * `resumed`: that was so when this try began.
 */
type Job = { readonly item: Item; begun: boolean; readonly resumed: boolean };

type Asked = { readonly at: number; readonly again: number; readonly mark: string; readonly number: number };

/** How a try ended short of the end: it stays, whole, or it is `stuck` halfway. `undefined`: nothing of it is left. */
type End = { readonly kind: "kept" | "stuck"; readonly why: Why[] } | undefined;

type Whole = Extract<Folder, { readonly kind: "ours" }>;

/** The stages from which something of a run may be gone. */
const BEGUN: ReadonlySet<CleanStage> = new Set(["removing", "branch", "sessions"]);

/** The loop's hands: what it does with what one run left. */
class Cleaning {
	readonly #with: Parts;
	readonly #tasks: Tasks;
	readonly #ctx: Context;
	/** When, for which try and which pull request GitHub was last asked for an item, and when again if that is still not over. */
	readonly #asked = new Map<string, Asked>();

	constructor(parts: Parts, retryMs: number, ctx: Context) {
		this.#with = parts;
		this.#tasks = new Tasks(ctx, retryMs);
		this.#ctx = ctx;
	}

	/** Begins all that is due, and waits for none of it; answers when the next thing is. */
	async turn(): Promise<number> {
		const { store, boards } = this.#with;
		const seen = new Map<BoardId, Seen>();
		for (const look of (await boards.heads.all.page({}, BOARDS_MAX, this.#ctx)).items) {
			const [snapshot] = (await boards.snapshots.one.page({ board: look.board }, 1, this.#ctx)).items;
			if (snapshot?.repo === look.repo) seen.set(look.board, { look, snapshot });
		}
		let next = Number.POSITIVE_INFINITY;
		for (const item of await itemsIn(store, seen, this.#ctx)) {
			const ask = this.#askAt(item, seen.get(item.board));
			// A person's answer is still on its way to its agent: only they end that.
			const mayGo = item.run === undefined || item.run.answer === "" || item.clean.stage !== "idle";
			const due = mayGo ? dueAt(item.clean, item.over) : Number.POSITIVE_INFINITY;
			const first = Math.min(ask, due);
			// One that is due is looked at again soon: its task may end without a word, as when a person asked meanwhile.
			next = Math.min(next, Math.max(first, Date.now() + this.#with.turnMs));
			if (first <= Date.now()) {
				const work = ask <= Date.now() ? () => this.#ask(item) : () => this.#go(item);
				this.#tasks.start(keyOf(item), `what ${item.repo}#${item.issue} left`, work);
			}
		}
		return next;
	}

	/** Waits for every task: the loop is over, and their context with it. */
	over(): Promise<void> {
		return this.#tasks.over();
	}

	/**
	 * When GitHub is to be asked about the pull request of `item` (`Infinity`: not): once it is gone from the open ones, and again
	 * only if it comes back to them.
	 */
	#askAt({ repo, run, clean, ...of }: Item, seen: Seen | undefined): number {
		const { reported, pull } = clean;
		if (reported === 0 || pull?.merged === true || isUnderWay(clean) || clean.stage === "told")
			return Number.POSITIVE_INFINITY;
		const last = this.#asked.get(keyOf(of));
		// What it said of an older one is no answer about this.
		const asked = last?.number === reported ? last : undefined;
		// The board looks at one repository, and a look from before the report doesn't show the pull request yet.
		const look = seen?.look.repo === repo ? seen.look : undefined;
		if (run !== undefined && (look === undefined || (run.stage === "pr" && look.since <= run.since)))
			return Number.POSITIVE_INFINITY;
		const isListed = look?.heads.some((head) => head.pull === reported) === true;
		// A person who wants another look wants one at this as well: one that was closed may have been merged since.
		const isWanted = clean.stage === "asked" && asked?.mark !== clean.mark;
		if (pull !== null) {
			const isBack = isListed && look !== undefined && look.since > (asked?.at ?? 0);
			return isBack || isWanted ? 0 : Number.POSITIVE_INFINITY;
		}
		if (isListed) return Number.POSITIVE_INFINITY;
		return isWanted ? 0 : (asked?.again ?? 0);
	}

	/** Asks GitHub what became of the pull request of `item`, and keeps that. */
	async #ask(item: Item): Promise<void> {
		const { github } = this.#with;
		const { repo, clean } = item;
		const at = Date.now();
		this.#asked.set(keyOf(item), { at, again: at + ASK_AGAIN_MS, mark: clean.mark, number: clean.reported });
		const pull = await pullAt({ repo, number: clean.reported }, github, this.#ctx).catch((error: unknown) => {
			// The board says itself that GitHub can't be read.
			if (error instanceof GitHubFailed) return undefined;
			throw error;
		});
		if (pull === undefined || (pull.open && clean.pull === null)) return;
		// GitHub always says when. If not, it was merged only now for all anyone here knows.
		const { merged, head, branch, mergedAt } = pull;
		const number = clean.reported;
		const over = { number, merged, head, branch, at: epochOf(mergedAt || at) };
		await this.#step(item, { kind: "pull", number, pull: pull.open ? null : over });
	}

	/** Does all that is left to do for `item`, and keeps why when it can't. */
	async #go(item: Item): Promise<void> {
		// One that is resumed may have been cut short anywhere.
		const resumed = BEGUN.has(item.clean.stage);
		const job: Job = { item, begun: resumed, resumed };
		let end: End;
		try {
			end = await this.#next(job);
		} catch (error) {
			if (error instanceof Superseded || this.#ctx.abortSignal?.aborted === true) return;
			const why = whyFailed(error);
			if (why.kind === "machine")
				reportError(`issue-crunch: what ${item.repo}#${item.issue} left could not be seen to`, error, this.#ctx);
			end = { kind: job.begun ? "stuck" : "kept", why: [why] };
		}
		if (end !== undefined) await this.#step(item, { ...end, mark: item.clean.mark });
	}

	#step(item: Item, event: CleanEvent): Promise<Stepped> {
		const { board, issue, orphan } = item;
		return this.#with.store.cleanUpStep({ board, issue, orphan, event }, this.#ctx);
	}

	/** Stores that `item` is one step further. */
	async #further(item: Item, event: CleanEvent): Promise<void> {
		goOn(await this.#step(item, event));
	}

	/** The way to the machine of `item`, for the people it is for; or why there is none. */
	async #reach(item: Item): Promise<Looking | Why> {
		const { desk, machines, fetches, pauseMs } = this.#with;
		if (!isNamedByRun(item, item.issue)) return because("unsure", `${item.worktree}\n${item.branch}`);
		const project = await bounded((ctx) => desk.projectOf(item.board, ctx), this.#ctx);
		if (project === null) return because("project");
		if (!(await machines.has({ project, machine: item.machine }, this.#ctx))) return because("noMachine");
		const commands = commandsOf(machines, item, project, item.clean.by || undefined);
		return lookingAt({ commands, fetches, pauseMs }, item, this.#ctx);
	}

	/** Goes on with a clean-up from its stage. */
	async #next(job: Job): Promise<End> {
		const { item } = job;
		const { stage, press, commit } = item.clean;
		if (stage === "sessions") return this.#end(item);
		if (stage === "told") {
			const { board, issue, orphan } = item;
			await this.#with.store.dismissRemains({ board, issue, orphan }, this.#ctx);
			return undefined;
		}
		const looking = await this.#reach(item);
		if ("kind" in looking) return { kind: job.begun ? "stuck" : "kept", why: [looking] };
		if (stage === "branch") return this.#unbranch(item, looking, commit);
		if (stage === "removing") {
			// Once nothing else is removed or fetched there: an older try may still be at it.
			const folder = await this.#alone(item, looking, () => folderOf(looking, item, this.#ctx));
			if (folder.kind === "not") return { kind: "stuck", why: [await whyHalfway(looking, folder, item)] };
			if (folder.kind === "gone") {
				await this.#further(item, { kind: "removed", mark: item.clean.mark });
				return this.#unbranch(item, looking, commit);
			}
			if (lacksFiles(folder)) return { kind: "kept", why: [because("partly"), ...whyKeep([], folder, NONE, "")] };
			// All that was committed is there, so all is asked anew.
			job.begun = false;
		}
		return press === null ? this.#check(job, looking) : this.#thrown(job, looking, press);
	}

	/** Runs `work` while no other removal, and no fetch, is at work in the clone of `item`. */
	#alone<T>({ machine }: Item, { clone }: Looking, work: () => Promise<T>): Promise<T> {
		return this.#with.fetches.take(`${machine} ${clone.common}`, () => {
			this.#ctx.abortSignal?.throwIfAborted();
			return work();
		});
	}

	/** Cleans up a run whose pull request is merged, if nothing speaks against it. */
	async #check(job: Job, looking: Looking): Promise<End> {
		const { item } = job;
		const { reported, pull } = item.clean;
		const ofPull = pullWhy({ pull, reported, branch: item.branch }, Date.now());
		if (!(await this.#isAtRest(item))) return { kind: "kept", why: [...ofPull, because("busy")] };
		const folder = await folderOf(looking, item, this.#ctx);
		// Whoever removed it by hand is done with it. While its issue is open, its branch may still be built on.
		const isDone = item.over || ofPull.length === 0;
		if (folder.kind === "gone" && barsOf(folder).length === 0 && (isDone || folder.branchAt === ""))
			return this.#end(item);
		const commits =
			pull?.merged === true && folder.kind === "ours"
				? await commitsBeside(looking, item, folder.commit, pull, this.#ctx)
				: NONE;
		// Until files that a removal took are back, or all of it is thrown away.
		const partly = item.clean.cut && lacksFiles(folder) ? [because("partly")] : [];
		const why = [...partly, ...whyKeep(ofPull, folder, commits, String(pull?.number ?? ""))];
		if (why.length > 0 || folder.kind !== "ours") return { kind: "kept", why };
		return this.#take(job, looking, folder, false);
	}

	/** Removes what a person pressed Throw away on, if it is just what they were shown. */
	async #thrown(job: Job, looking: Looking, press: Press): Promise<End> {
		const { item } = job;
		const { mark } = item.clean;
		const refuse = (...why: Why[]): End => ({ kind: "kept", why });
		const isLate = Date.now() - press.at > PRESS_LATE_MS;
		if (isLate && !job.resumed) return refuse(because("late"));
		if (!(await this.#isAtRest(item))) return { kind: job.resumed ? "stuck" : "kept", why: [because("busy")] };
		const shown = { at: press.lookedAt, run: stateOf(item) };
		const { folder, loss } = await lossAt(looking, item, shown, this.#ctx);
		// Only while all of it is there can anyone say that nothing was removed.
		const cut = job.resumed ? [because("partly")] : [];
		if (loss.bars.length > 0) return refuse(...cut, ...loss.bars);
		if (loss.print !== press.print || loss.commit !== press.commit) {
			return refuse(...(job.resumed ? cut : [because("different")]));
		}
		if (isLate) return refuse(because("late"));
		// git asks for force only when files are not committed, and without it looks once more itself.
		if (folder.kind === "ours") return this.#take(job, looking, folder, folder.changed.length > 0);
		await this.#further(item, { kind: "removing", mark, commit: loss.commit });
		await this.#further(item, { kind: "removed", mark });
		job.begun = true;
		return this.#unbranch(item, looking, loss.commit);
	}

	/**
	 * Removes the worktree, found as `folder` and allowed to go as that, and then the rest. Stored first, so that from here on
	 * nothing starts in it. Then all of it is looked at once more, and anything that is different ends it.
	 */
	#take(job: Job, looking: Looking, folder: Whole, force: boolean): Promise<End> {
		const { item } = job;
		const { mark, press } = item.clean;
		const commit = commitOf(folder);
		return this.#alone(item, looking, async (): Promise<End> => {
			await this.#further(item, { kind: "removing", mark, commit });
			if (!(await this.#isAtRest(item))) return { kind: "kept", why: [because("busy")] };
			const again = await folderOf(looking, item, this.#ctx);
			if (printOf(again) !== printOf(folder)) return { kind: "kept", why: changedSince(folder, again, press) };
			if (!(await this.#isAtRest(item))) return { kind: "kept", why: [because("busy")] };
			const ran = await removeWorktree(looking.gits, item, force).catch((error: unknown) => {
				// Refused before it ran; whatever else happened, it may have.
				job.begun = !(error instanceof NotAllowed);
				throw error;
			});
			job.begun = true;
			const after = await folderOf(looking, item, this.#ctx);
			if (after.kind === "not") {
				const said = ran.code === 0 ? [] : [because("git", endOf(ran))];
				return { kind: "stuck", why: [await whyHalfway(looking, after, item), ...said] };
			}
			if (after.kind === "ours") {
				const missing = lacksFiles(after) && !lacksFiles(folder) ? [because("partly")] : [];
				return { kind: "kept", why: [...missing, because("git", endOf(ran)), ...whyKeep([], after, NONE, "")] };
			}
			await this.#further(item, { kind: "removed", mark });
			return this.#unbranch(item, looking, commit);
		});
	}

	/**
	 * Deletes the run's branch, if that is still at `commit` and in use nowhere; else it is someone's, and stays. That is said, but
	 * to a person who was told so before they pressed.
	 */
	async #unbranch(item: Item, looking: Looking, commit: string): Promise<End> {
		const { gits } = looking;
		const { press } = item.clean;
		const look = async () => {
			const at = await branchCommit(gits.git, item.repository, item.branch);
			if (at === "") return "gone";
			return at !== commit || (await isUsed(looking, item)) ? "theirs" : "ours";
		};
		try {
			let branch = await look();
			if (branch === "ours") {
				const ran = await deleteBranch(gits, item);
				branch = await look();
				if (branch === "ours") return { kind: "stuck", why: [because("branch", endOf(ran))] };
			}
			const wasTold = press !== null && commit === "";
			if (branch === "theirs" && !wasTold) {
				const { board, issue, orphan, clean } = item;
				const word = { mark: clean.mark, why: [because("branchStays", item.branch)] };
				await this.#archive(item);
				goOn(await this.#with.store.letBranchStay({ board, issue, orphan, ...word }, this.#ctx));
				return undefined;
			}
		} catch (error) {
			if (this.#ctx.abortSignal?.aborted === true || error instanceof Superseded) throw error;
			return { kind: "stuck", why: [whyFailed(error)] };
		}
		await this.#further(item, { kind: "unbranched", mark: item.clean.mark });
		return this.#end(item);
	}

	/** Archives the sessions of a run of which nothing is left on the machine, and forgets it. */
	async #end(item: Item): Promise<End> {
		const { board, issue, orphan, clean } = item;
		await this.#archive(item);
		goOn(await this.#with.store.forgetRemains({ board, issue, orphan, mark: clean.mark }, this.#ctx));
		return undefined;
	}

	/** Archives the sessions of a run, but one that someone talks to. */
	async #archive(item: Item): Promise<void> {
		const { desk } = this.#with;
		for (const session of await this.#sessionsOf(item)) {
			await bounded(async (ctx) => {
				if (!(await desk.atWork(session, ctx))) await desk.archive(session, ctx);
			}, this.#ctx).catch((error: unknown) => {
				this.#ctx.abortSignal?.throwIfAborted();
				// It is in nobody's way: the run is forgotten all the same.
				reportError(`issue-crunch: session ${session} was not archived`, error, this.#ctx);
			});
		}
	}

	async #sessionsOf(item: Item) {
		const { board, issue, orphan } = item;
		const stored = await this.#with.store.runSessions.ofRun.page({ board, issue, orphan }, REMAINS_MAX, this.#ctx);
		return sessionsOf(item, stored.items);
	}

	/** Whether no agent of `item` works, as their workers say, and nobody reviews its pull request. */
	async #isAtRest(item: Item): Promise<boolean> {
		const { store, desk } = this.#with;
		const { board, issue, repo, clean } = item;
		const reviews = (await store.reviews.ofBoard.page({ board }, REVIEWS_MAX, this.#ctx)).items;
		const mine = reviews.filter((one) => one.repo === repo && (one.issue === issue || one.pull === clean.reported));
		if (mine.some((one) => isReviewing(one) || isInSlot(one))) return false;
		for (const session of await this.#sessionsOf(item)) {
			const works = bounded((ctx) => desk.atWork(session, ctx), this.#ctx).catch((error: unknown) => {
				this.#ctx.abortSignal?.throwIfAborted();
				reportError(`issue-crunch: session ${session} could not be looked at`, error, this.#ctx);
				return true;
			});
			if (await works) return false;
		}
		return true;
	}
}

/** Why a folder that was found as `before` a moment ago, and is `now` another, stays. */
function changedSince(before: Whole, now: Folder, press: Press | null): Why[] {
	if (press !== null) return [because("different")];
	const why = whyKeep([], now, now.kind === "ours" && now.commit === before.commit ? NONE : "unknown", "");
	return why.length === 0 ? [because("unknownCommits")] : why;
}

/** No commit that anyone would miss. */
const NONE: Commits = { count: 0, names: [] };

/** What is left of the runs of all boards, by what the store and the boards' looks say now. */
export async function itemsIn(
	store: Reference<typeof CodingStore>,
	seen: ReadonlyMap<BoardId, { readonly snapshot: Snapshot }>,
	ctx: Context,
): Promise<Item[]> {
	const runs = (await store.runs.all.page({}, RUNS_MAX, ctx)).items;
	const orphans = (await store.orphans.all.page({}, REMAINS_MAX, ctx)).items;
	const cleanUps = (await store.cleanUps.all.page({}, REMAINS_MAX, ctx)).items;
	const places = (await store.places.all.page({}, PLACES_MAX, ctx)).items;
	const setters = new Map(places.map(({ board, by }) => [board, by]));
	return itemsOf(
		runs,
		orphans,
		cleanUps,
		(board) => setters.get(board),
		({ board, repo, issue }) => {
			const snapshot = seen.get(board)?.snapshot;
			return snapshot?.repo === repo && !isOpen(snapshot, issue);
		},
	);
}

/**
 * The commands on `item`'s machine for the people it is for: `by`, who pressed (left out: who queued it), and who set where its
 * board's agents work. A run that the board let go of has no such settings any more: for that, whoever presses is enough.
 */
export function commandsOf(
	machines: Machines,
	item: Item,
	project: Parameters<Machines["mayUse"]>[1]["project"],
	by: Item["by"] | undefined,
): Commands {
	const { board, machine, orphan } = item;
	const setter = by !== undefined && orphan !== "" ? by : item.setter;
	return commandsFor(machines, { board, project, machine }, { queuer: by ?? item.by, setter });
}

/** The way to look at `item`'s folder through `commands`; or why there is none, when its clone can't be used. */
export async function lookingAt(
	{ commands, fetches, pauseMs }: Pick<Looking, "commands" | "fetches" | "pauseMs">,
	item: Item,
	ctx: Context,
): Promise<Looking | Why> {
	const gits = gitWith(commands, ctx, ctx);
	const clone = await cloneAt(gits.git, item.repository);
	if ("code" in clone) return because("clone", endOf(clone));
	return { commands, gits, clone, fetches, pauseMs };
}

/** Another board has an agent at work on the very same branch. */
class InUse extends Error {}

/** Ends a try that was overtaken by another, or that may not go on. */
function goOn(stepped: Stepped): void {
	if (stepped === "overtaken") throw new Superseded("the clean-up was overtaken");
	if (stepped === "busy") throw new InUse("an agent is at work there");
}

/** Why a look or a removal came to nothing. */
export function whyFailed(error: unknown): Why {
	if (error instanceof InUse) return because("busy");
	if (error instanceof NotAllowed) return because(error.who);
	if (error instanceof Unsure) return because("unsure", error.message);
	return because("machine", wordsOf(error));
}
