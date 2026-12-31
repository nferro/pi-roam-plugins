// What the tests of reviews and merges stand on: a board on a real server, over a real git in a temporary folder, a fake Pi
// and a fake GitHub, with an agent's pull request on it.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type KindServer, kindServer, type PagePerson, within } from "@earendil-works/pi-roam/v1/testing";
import {
	type BoardId,
	BoardKind,
	type CodeReport,
	CodingReports,
	type MergePress,
	type Remains,
	type Review,
	type ReviewFinding,
	ReviewReports,
	type Rounds,
	type Run,
} from "../contract.ts";
import { issueCrunchServer } from "../facet.ts";
import { pressOf } from "../merge-rules.ts";
import { issueCrunchPlugin } from "../plugin.ts";
import { type Counts, NO_ROUNDS, runOfPull, shownReviewOf } from "../reviews.ts";
import { ACTIVE } from "../runs.ts";
import { type Clone, clone } from "./clone.ts";
import { FakeDesk, type FakeSession } from "./fake-desk.ts";
import { FakeRepository, pullNode } from "./fake-github.ts";
import { FakeMachines } from "./fake-machines.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const REPO = "acme/app";

export type Board = Reference<typeof BoardKind.contract>;
export type Holding = (ref: Board, ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
type PullMore = NonNullable<Parameters<typeof pullNode>[1]>;

export const blocking: ReviewFinding = {
	kind: "blocking",
	file: "src/parse.ts",
	line: 7,
	wrong: "An empty file throws.",
	shown: "parse('') reads [0] of nothing",
};
export const remark: ReviewFinding = { kind: "remark", wrong: "The name is odd.", shown: "Read it" };

export class ReviewStage {
	readonly desk = new FakeDesk();
	readonly machines = new FakeMachines();
	readonly on: Clone = clone();
	readonly repository = new FakeRepository(
		Array.from({ length: 6 }, (_, at) => ({ number: at + 1, labels: ["ready-for-agent"] })),
	);
	k!: KindServer<typeof BoardKind>;
	ann!: PagePerson;
	board!: BoardId;
	/** Agents at once. */
	atOnce = 2;

	async open(): Promise<void> {
		const server = issueCrunchServer(
			(query, variables, ctx) => this.repository.github(query, variables, ctx),
			() => this.desk,
			{ everyMs: 20, settleMs: 0 },
			() => this.machines,
			50,
		);
		this.k = await kindServer({ name: issueCrunchPlugin.name, root: ROOT, server }, BoardKind, context);
		this.ann = await this.k.person("Ann");
		this.board = await this.k.thingIn(this.k.pi, "Issues", { repo: REPO });
	}

	async close(): Promise<void> {
		await this.k.close();
		this.on.remove();
	}

	/** Runs `fn` with the board held as `who`, once GitHub was read. */
	as(who: PagePerson, fn: Holding): Promise<void> {
		return this.k.holding(who, this.k.pi, this.board, async (ref, ctx) => {
			await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
			await fn(ref, ctx);
		});
	}

	asAnn(fn: Holding): Promise<void> {
		return this.as(this.ann, fn);
	}

	/** Runs `fn` as Ann, once she said where agents work. */
	coding(fn: Holding): Promise<void> {
		return this.asAnn(async (ref, ctx) => {
			await ref.setWorkplace!(
				{
					machine: "mac" as MachineId,
					repository: this.on.repository,
					worktrees: this.on.worktrees,
					atOnce: this.atOnce,
					setup: "",
					checks: "npm test",
					notes: "",
					model: null,
				},
				ctx,
			);
			await fn(ref, ctx);
		});
	}

	/** Has pull request `number` on the fake GitHub be as `more` says, beside the others. */
	pull(number: number, more: PullMore): void {
		const others = this.repository.pulls.filter((one) => one.number !== number);
		this.repository.pulls = [...others, pullNode(number, more)];
	}

	/** Changes what `more` says of pull request `number`, and nothing else. */
	change(number: number, more: Partial<ReturnType<typeof pullNode>>): void {
		this.repository.pulls = this.repository.pulls.map((one) => (one.number === number ? { ...one, ...more } : one));
	}

	/** Has GitHub say that pull request `number` was merged `minutes` ago, and its issue `issue` closed with it (0: none). */
	merged(number: number, issue: number, minutes = 11): void {
		this.change(number, { state: "MERGED", mergedAt: new Date(Date.now() - minutes * 60_000).toISOString() });
		if (issue !== 0) this.repository.issues.get(issue)!.open = false;
	}

	/** Commits `file` in the worktree of `run` and pushes it as pull request `number`; answers the commit. */
	push({ worktree, branch, issue, base }: Run, number: number, file: string, more: PullMore = {}): string {
		writeFileSync(join(worktree, file), `${file}\n`);
		this.on.git(["add", "."], worktree);
		this.on.git(["commit", "-q", "-m", file], worktree);
		this.on.git(["push", "-q", "origin", branch], worktree);
		const commit = this.on.pull(number, branch);
		this.pull(number, {
			head: branch,
			base,
			body: `Fixes #${issue}\n\n## Evidence\n\nThe test failed before.`,
			commit,
			...more,
		});
		return commit;
	}

	/** Reports as `session`'s agents that build an issue. */
	report(session: SessionId, issue: number, said: CodeReport & { answers?: string }): Promise<null> {
		const principal = { kind: "worker", session } as const;
		return this.k.host.root(
			async (ctx) => (await ctx.get(CodingReports, { board: this.board })).report({ issue, ...said }, ctx),
			context,
			{ principal },
		);
	}

	/** Reports as `session`'s agents that review a pull request, and comes to rest, but for one that `talksOn`. */
	async reviewed(
		session: SessionId,
		pull: number,
		head: string,
		findings: readonly ReviewFinding[] = [],
		{ talksOn = false, ...more }: { checked?: string; byHand?: string; talksOn?: boolean } = {},
	): Promise<void> {
		const said = { pull, head, findings: [...findings], checked: "All of it.", byHand: "", ...more };
		const principal = { kind: "worker", session } as const;
		await this.k.host.root(
			async (ctx) => (await ctx.get(ReviewReports, { board: this.board })).report(said, ctx),
			context,
			{ principal },
		);
		if (!talksOn) this.desk.of(session).standing = "idle";
	}

	/** Has an agent build `issue` and report pull request `number`; answers its run and its session, at rest. */
	async opened(ref: Board, issue: number, number: number, ctx: Ctx<PiRoamPrincipal>, more: PullMore = {}) {
		await ref.queueIssue!({ issue }, ctx);
		const run = await this.run(ref, issue, "working", ctx);
		const its = this.desk.of(run.session);
		const commit = this.push(run, number, `${issue}.txt`, more);
		await this.report(run.session, issue, pr(number));
		its.standing = "idle";
		return { run, its, commit };
	}

	/** What a person presses Merge on, as the board shows pull request `number` to `ref` now. */
	press(ref: Board, number: number): MergePress {
		const pull = ref.snapshot!.value!.pulls.find((one) => one.number === number)!;
		const head = ref.heads!.value.find((one) => one.pull === number)!;
		const review = ref.reviews!.value.find((one) => one.pull === number);
		const run = runOfPull(number, review, ref.runs!.value);
		return pressOf(number, { ...pull, ...head }, review, run !== undefined && ACTIVE.has(run.stage));
	}

	/** Answers the question that `ref` shows of `issue`, once it does. */
	async answer(ref: Board, issue: number, answer: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		const { since } = await this.run(ref, issue, "waiting", ctx);
		await ref.answerRun!({ issue, answer, since }, ctx);
	}

	/** Sends pull request `pull` back again, as a person who sees what `ref` shows. */
	async sendBack(ref: Board, pull: number, note: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		const review = shownReviewOf(ref.reviews!.value.find((one) => one.pull === pull));
		await ref.sendBack!({ pull, note, review }, ctx);
	}

	/** Waits until the pull requests of `issue` went back by themselves as often as `is` says. */
	async rounds(ref: Board, issue: number, is: (rounds: Counts) => boolean, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		const of = (all: readonly Rounds[]) => all.find((one) => one.issue === issue) ?? NO_ROUNDS;
		await until(ref.rounds!, (now) => is(of(now)), within(`#${issue} after ${is}`, ctx));
	}

	/** Deletes the board, as Ann. */
	async removeBoard(): Promise<void> {
		await this.k.host.root(async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: this.k.pi });
			await withTicks(place, "move")!.removeThing({ thing: this.board }, ctx);
		}, context);
	}

	/** Waits until the run of `issue` is as `is` says. */
	async run(ref: Board, issue: number, is: Run["stage"] | ((run: Run) => boolean), ctx: Ctx<PiRoamPrincipal>) {
		const found = (all: readonly Run[]) => all.find((one) => one.issue === issue);
		const right = (one: Run | undefined) =>
			one !== undefined && (typeof is === "string" ? one.stage === is : is(one));
		return found(await until(ref.runs!, (now) => right(found(now)), within(`#${issue} as ${is}`, ctx)))!;
	}

	/** Waits until what `issue` left is as `is` says (`"gone"`: the board forgot it). */
	async left(
		ref: Board,
		issue: number,
		is: "gone" | ((remains: Remains) => boolean),
		ctx: Ctx<PiRoamPrincipal>,
	): Promise<Remains> {
		const found = (all: readonly Remains[]) => all.find((one) => one.issue === issue);
		const right = (one: Remains | undefined) => (is === "gone" ? one === undefined : one !== undefined && is(one));
		// It is among the runs until it is forgotten, however it shows.
		if (is === "gone")
			await until(ref.runs!, (now) => !now.some((run) => run.issue === issue), within(`#${issue} gone`, ctx));
		return found(await until(ref.remains!, (now) => right(found(now)), within(`#${issue} as ${is}`, ctx)))!;
	}

	/** Waits until the review of pull request `pull` is as `is` says. */
	async review(
		ref: Board,
		pull: number,
		is: Review["stage"] | ((review: Review) => boolean),
		ctx: Ctx<PiRoamPrincipal>,
	) {
		const found = (all: readonly Review[]) => all.find((one) => one.pull === pull);
		const right = (one: Review | undefined) =>
			one !== undefined && (typeof is === "string" ? one.stage === is : is(one));
		return found(await until(ref.reviews!, (now) => right(found(now)), within(`#${pull} as ${is}`, ctx)))!;
	}

	/** Waits for the session that reviews `pull`, once it was told what to do. `after`: another than this one. */
	async reviewer(ref: Board, pull: number, ctx: Ctx<PiRoamPrincipal>, after?: FakeSession): Promise<FakeSession> {
		const { session } = await this.review(
			ref,
			pull,
			(one) => one.stage === "reviewing" && one.session !== "" && one.session !== after?.session,
			ctx,
		);
		await eventually(() => this.desk.of(session).told.length > 0, `the brief on #${pull}`, ctx);
		return this.desk.of(session);
	}

	/** Has GitHub looked at anew, and waits until the board saw it. */
	async look(ref: Board, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		await ref.refresh!(ctx);
		const { asked } = ref.freshness!.value;
		await until(ref.freshness!, (now) => now.checked >= asked && now.asked <= now.checked, within("a look", ctx));
	}
}

/** An agent's report of its pull request `pull`. */
export const pr = (pull: number, answers?: string): CodeReport & { answers?: string } => ({
	outcome: "pr",
	pull,
	checked: "npm test passed",
	toCheck: "Nothing",
	...(answers === undefined ? {} : { answers }),
});

/** Waits until `check` holds: the fakes tell nobody when they change. */
export async function eventually(check: () => boolean, what: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const waiting = within(what, ctx);
	while (!check()) {
		if (waiting.abortSignal?.aborted === true) throw waiting.abortSignal.reason;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

/** Time enough for something that must not happen. */
export const aWhile = () => new Promise((resolve) => setTimeout(resolve, 200));
