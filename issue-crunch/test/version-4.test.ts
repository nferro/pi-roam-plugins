// Boards made by version 0.4.1 of the plugin (version 4 of the kind): their store opens with today's code as it was, a run
// that had its pull request open already gets its review by itself, and a page and an agent that still hold what 0.4.1 gave
// them go on working.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type EpochMs,
	epochNow,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore, serveCodingStore } from "../coding-store.ts";
import {
	BoardKind,
	BoardKindV1,
	BoardKindV2,
	BoardKindV3,
	BoardKindV4,
	CodingReports,
	CodingReportsV1,
	TriageReports,
} from "../contract.ts";
import { serveLooks } from "../looks.ts";
import { serveReviewLoop } from "../review-loop.ts";
import { BoardStore, serveStore } from "../store.ts";
import { serveTriageStore } from "../triage-store.ts";
import { Turns } from "../turns.ts";
import { type Clone, clone } from "./clone.ts";
import { FakeDesk } from "./fake-desk.ts";
import { FakeRepository, pullNode } from "./fake-github.ts";
import { FakeMachines } from "./fake-machines.ts";
import { blocking, pr, ReviewStage } from "./review-stage.ts";
import { type StoreFile, storeFile } from "./store-file.ts";
import { StoreV1, versionOne } from "./version-1.ts";
import { CodingV4, codingOfVersionFour, type RunV4 } from "./version-4.ts";

const board = ids.thing("board-1", BoardKind);
const repo = "acme/app";
const by = ids.person("ann");
const issue = (number: number) => ({ number, title: "", url: "", labels: [], blockedBy: 0 });
const snapshot = { repo, defaultBranch: "main", issues: [1, 2].map(issue), pulls: [], epics: [], landed: [] };

const run = (number: number, more: Partial<RunV4>): RunV4 => ({
	board,
	issue: number,
	repo,
	stage: "stopped",
	since: epochNow() - 60_000,
	place: number,
	by,
	turn: `t${number}`,
	resume: false,
	answer: "",
	halt: false,
	quiet: true,
	epic: 0,
	base: "main",
	branch: `crunch/${number}`,
	machine: "mac",
	repository: "",
	worktree: `/wt/${number}`,
	tree: "ready",
	worked: true,
	session: `s${number}` as SessionId,
	remindedAt: 0,
	retriedAt: 0,
	report: null,
	trouble: null,
	...more,
});

let file: StoreFile;
let on: Clone;
before(async () => {
	file = await storeFile();
	on = clone();
});
after(async () => {
	await file.remove();
	on.remove();
});

it("opens the store 0.4.1 wrote, and reviews the pull request that was open already by itself", async () => {
	const opened = run(1, {
		stage: "pr",
		quiet: false,
		repository: on.repository,
		report: { outcome: "pr", pull: 50, checked: "npm test passed", toCheck: "Try it" },
	});
	const asks = run(2, { stage: "waiting", report: { outcome: "blocked", blocker: "No key." } });
	const workplace = {
		machine: "mac",
		repository: on.repository,
		worktrees: on.worktrees,
		atOnce: 1,
		setup: "",
		checks: "",
		notes: "",
		model: null,
	};
	await file.on(versionOne, async (host) => {
		await (await host.get(StoreV1, {}, context)).put({ board, problem: "none", snapshot }, context);
	});
	await file.on(codingOfVersionFour, async (host) => {
		const places = [{ board, repo, by, paused: 7, workplace }];
		const left = [{ board, issue: 9, why: "pull" }];
		await (await host.get(CodingV4, {}, context)).put({ runs: [opened, asks], places, left }, context);
	});

	on.commitTo("crunch/1", "a.txt");
	const commit = on.pull(50, "crunch/1");
	const repository = new FakeRepository([{ number: 1 }, { number: 2 }]);
	repository.pulls = [pullNode(50, { head: "crunch/1", body: "Fixes #1", commit })];
	const desk = new FakeDesk();
	const today = defineFacet((host) => {
		serveStore(host);
		serveTriageStore(host);
		serveCodingStore(host);
		serveLooks(host, repository.github);
		serveReviewLoop(host, {
			deskOf: () => desk,
			machinesOf: () => new FakeMachines(),
			pace: { everyMs: 20, settleMs: 0 },
			retryMs: 50,
			fetches: new Turns(),
		});
	});
	await file.on(today, async (host) => {
		const coding = await host.get(CodingStore, {}, context);
		const runs = (await coding.runs.ofBoard.page({ board }, 10, context)).items;
		assert.deepEqual(runs, [opened, asks]);
		assert.deepEqual((await coding.places.one.page({ board }, 1, context)).items, [
			{ board, repo, by, paused: 7, workplace },
		]);
		assert.deepEqual((await coding.left.ofBoard.page({ board }, 10, context)).items, [{ issue: 9, why: "pull" }]);
		assert.deepEqual((await coding.presses.all.page({}, 10, context)).items, []);
		// The next look at GitHub is due by itself; asked for here, so that the test need not wait two minutes.
		await (await host.get(BoardStore, {}, context)).ask({ board }, context);
		await host.root(async (ctx) => {
			while (desk.sessions[0]?.told.length !== 1) {
				within("the review", ctx).abortSignal?.throwIfAborted();
				await new Promise((resolve) => setTimeout(resolve, 5));
			}
		}, context);
		assert.match(desk.sessions[0]!.told[0]!.text, new RegExp(`#50[\\s\\S]*${commit}[\\s\\S]*npm test passed`));
		const [review] = (await coding.reviews.one.page({ board, pull: 50 }, 1, context)).items;
		assert.deepEqual([review?.issue, review?.by, review?.head], [1, by, commit]);
	});
	// And once more, with a review in it.
	await file.on(
		defineFacet((host) => {
			serveCodingStore(host);
		}),
		async (host) => {
			const coding = await host.get(CodingStore, {}, context);
			const [review] = (await coding.reviews.all.page({}, 10, context)).items;
			assert.deepEqual([review?.pull, review?.stage], [50, "reviewing"]);
			const head = { head: commit, base: "main" };
			const facts = { ...head, draft: false, conflict: true, checks: "passed", merge: "dirty" } as const;
			const found = { lookedAt: epochNow() as EpochMs, pulls: [{ ...facts, pull: 50 }] };
			await coding.tend({ board, repo, found, quietMs: 0 }, context);
			assert.equal((await coding.runs.one.page({ board, issue: 1 }, 1, context)).items[0]?.stage, "pr");
			await coding.clear({ board }, context);
			const left = (await coding.reviews.all.page({}, 10, context)).items;
			assert.deepEqual(
				left.map(({ pull, over }) => [pull, over]),
				[[50, true]],
				"until its session is stopped",
			);
		},
	);
});

it("leaves every version that has shipped as it was", () => {
	const shipped = [BoardKindV1, BoardKindV2, BoardKindV3, BoardKindV4].map(({ contract }) => contract);
	assert.deepEqual(
		[...shipped, CodingReportsV1, TriageReports].map(({ version, fingerprint }) => [version, fingerprint]),
		// As 0.4.1 has them. A list of names that one of them holds must not grow either.
		[
			[1, "8fada8d763400f7e"],
			[2, "d0b4cf21b3eab91c"],
			[3, "2776980faacb24c4"],
			[4, "12337a825cc642a7"],
			[1, "57565417dc6355d2"],
			[1, "d5b393e3a305db8e"],
		],
	);
});

let s: ReviewStage;
beforeEach(async () => {
	s = new ReviewStage();
	await s.open();
});
afterEach(() => s.close());

it("goes on serving a page and an agent that hold what 0.4.1 gave them, also while a pull request goes back", () =>
	s.coding(async (ref, ctx) => {
		await s.k.host.root(
			async (inner) => {
				const old = await inner.get(BoardKindV4.contract, { workspace: s.k.pi, thing: s.board });
				await until(old.snapshot!, (now) => now !== null, within("the first look", inner));
				await old.queueIssue!({ issue: 1 }, inner);
				const working = await s.run(ref, 1, "working", ctx);
				const commit = s.push(working, 50, "a.txt");
				const reports = (said: ReturnType<typeof pr>) =>
					s.k.host.root(
						async (agent) =>
							(await agent.get(CodingReportsV1, { board: s.board })).report({ issue: 1, ...said }, agent),
						context,
						{ principal: { kind: "worker", session: working.session } },
					);
				await reports(pr(50));
				const reviewer = await s.reviewer(ref, 50, ctx);
				await s.reviewed(reviewer.session, 50, commit, [blocking]);
				await until(
					old.runs!,
					([one]) => one?.stage === "working" && one.report === null,
					within("its way back", inner),
				);
				await reports(pr(50));
				await s.reviewer(ref, 50, ctx, reviewer);
			},
			context,
			{ principal: s.ann },
		);
		assert.notEqual(CodingReports.version, CodingReportsV1.version);
	}));
