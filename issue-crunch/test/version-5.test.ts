// Boards made by version 0.5.0 of the plugin (version 5 of the kind): their store opens with today's code as it was, and the run
// that was at its pull request then keeps its worktree, its branch and its sessions until that is merged, and is cleaned up after
// that. A page that still holds what 0.5.0 gave it goes on working.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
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
	BoardKindV5,
	CodingReports,
	ReviewReports,
} from "../contract.ts";
import { serveLooks } from "../looks.ts";
import { serveRemainsLoop } from "../remains-loop.ts";
import { serveReviewLoop } from "../review-loop.ts";
import { BoardStore, serveStore } from "../store.ts";
import { serveTriageStore } from "../triage-store.ts";
import { Turns } from "../turns.ts";
import { CleanStage, deleting } from "./clean-stage.ts";
import { pullNode } from "./fake-github.ts";
import { aWhile, eventually, pr } from "./review-stage.ts";
import { type StoreFile, storeFile } from "./store-file.ts";
import { StoreV1, versionOne } from "./version-1.ts";
import { CodingV4, codingOfVersionFour } from "./version-4.ts";
import { CodingV5, HeadsV5, versionFive } from "./version-5.ts";

const board = ids.thing("board-1", BoardKind);
const repo = "acme/app";
const by = ids.person("ann");
const [builder, reviewer] = ["s1", "r1"] as SessionId[];

let file: StoreFile;
before(async () => {
	file = await storeFile();
});
after(() => file.remove());

let s: CleanStage;
beforeEach(async () => {
	s = new CleanStage();
	await s.open();
});
afterEach(() => s.close());

it("opens the store 0.5.0 wrote, and removes nothing of a run at its pull request before that is merged", async () => {
	const worktree = join(s.on.worktrees, "1300");
	const branch = "crunch/1300-fix-the-parser";
	s.on.git(["fetch", "-q", "origin"]);
	s.on.git(["worktree", "add", "-q", "--no-track", "-b", branch, worktree, "origin/main"]);
	s.on.git(["commit", "-q", "--allow-empty", "-m", "the work"], worktree);
	s.on.git(["push", "-q", "origin", branch], worktree);
	s.fill(worktree);
	const head = s.on.pull(1330, branch);
	const since = epochNow() - 60 * 60_000;
	const issue = { number: 1300, title: "", url: "", labels: [], blockedBy: 0 };
	const pull = { number: 1330, title: "", url: "", draft: false, held: false, base: "main", conflict: false };
	const seen = { ...pull, checks: "passed" as const, issues: [1300] };
	const snapshot = { repo, defaultBranch: "main", issues: [issue], pulls: [seen], epics: [], landed: [] };
	await file.on(versionOne, async (host) => {
		await (await host.get(StoreV1, {}, context)).put({ board, problem: "none", snapshot }, context);
	});
	const run = {
		...{ board, issue: 1300, repo, stage: "pr", since, place: 1, by, turn: "t1", resume: false, answer: "" },
		...{ halt: false, quiet: false, epic: 0, base: "main", branch, machine: "mac", repository: s.on.repository },
		...{ worktree, tree: "ready", worked: true, session: builder!, remindedAt: 0, retriedAt: 0, trouble: null },
		report: { outcome: "pr", pull: 1330, checked: "all of it", toCheck: "Nothing" },
	};
	const workplace = {
		...{ machine: "mac", repository: s.on.repository, worktrees: s.on.worktrees, atOnce: 1 },
		...{ setup: "", checks: "", notes: "", model: null },
	};
	await file.on(codingOfVersionFour, async (host) => {
		const places = [{ board, repo, by, paused: 0, workplace }];
		await (await host.get(CodingV4, {}, context)).put({ runs: [run], places, left: [] }, context);
	});
	const report = { head, base: "main", session: reviewer!, findings: [], checked: "All.", byHand: "" };
	const review = {
		...{ board, pull: 1330, repo, stage: "reviewed", since, by, issue: 1300, turn: "r", attempt: 1, head },
		...{ base: "main", session: reviewer!, briefedAt: since, heardAt: since, remindedAt: 0, winding: false },
		...{ due: false, returned: "", over: false, trouble: null, report, before: null, answers: [] },
		claims: { checked: "", toCheck: "" },
	};
	const press = {
		...{ board, pull: 1330, press: "p1", repo, by, head, base: "main", pressedAt: since, stage: "refused", since },
		...{ problem: "running", detail: "", against: [], skipped: ["unit"], review: null },
	};
	const model = { provider: "acme", model: "claude-opus-5-6", thinking: "high" };
	const rounds = { board, issue: 1300, findingsBack: 1, fixesBack: 0 };
	const heads = [{ pull: 1330, head, merge: "clean", skipped: [], unclear: false }];
	await file.on(versionFive, async (host) => {
		const models = [{ board, review: model, recheck: null }];
		const gates = [{ board, frozen: false }];
		const rows = { reviews: [review], rounds: [rounds], models, presses: [press], gates };
		await (await host.get(CodingV5, {}, context)).put(rows, context);
		await (await host.get(HeadsV5, {}, context)).heads({ board, repo, since, whole: true, heads }, context);
	});

	// The issues of this stage are 1 to 6: this one is added.
	s.repository.issues.set(1300, { labels: ["ready-for-agent"], open: true, comments: [] });
	s.repository.pulls = [pullNode(1330, { head: branch, body: "Fixes #1300", commit: head })];
	const asSession = (session: SessionId) =>
		({ session, told: [], standing: "idle", armed: true, stopped: false, archived: false }) as never;
	s.desk.sessions.push(asSession(builder!), asSession(reviewer!));
	const parts = { deskOf: () => s.desk, machinesOf: () => s.machines, retryMs: 50, fetches: new Turns() };
	const today = defineFacet((host) => {
		serveStore(host);
		serveTriageStore(host);
		serveCodingStore(host);
		serveLooks(host, s.repository.github);
		serveReviewLoop(host, { ...parts, pace: { everyMs: 20, settleMs: 0 } });
		serveRemainsLoop(host, { ...parts, github: s.repository.github });
	});
	await file.on(today, async (host) => {
		const coding = await host.get(CodingStore, {}, context);
		const boards = await host.get(BoardStore, {}, context);
		const page = async () => (await coding.runs.ofBoard.page({ board }, 10, context)).items;
		assert.deepEqual(await page(), [run]);
		assert.deepEqual((await coding.reviews.all.page({}, 10, context)).items, [review]);
		assert.deepEqual((await coding.rounds.ofBoard.page({ board }, 10, context)).items, [
			{ issue: 1300, findingsBack: 1, fixesBack: 0 },
		]);
		assert.deepEqual((await coding.reviewModels.one.page({ board }, 1, context)).items, [
			{ review: model, recheck: null },
		]);
		assert.equal((await coding.presses.all.page({}, 10, context)).items[0]?.problem, "running");
		assert.deepEqual((await boards.heads.one.page({ board }, 1, context)).items[0]?.heads, heads);

		const asked: string[] = [];
		s.repository.asked = (query) => asked.push(query);
		const look = async () => {
			const before = asked.length;
			await boards.ask({ board }, context);
			await host.root((ctx) => eventually(() => asked.length > before, "the look", ctx), context);
			await aWhile();
		};
		for (let round = 0; round < 3; round += 1) await look();
		assert.equal(s.machines.ran.length, 0, "nobody even looks at it while its pull request is open");
		assert.ok(asked.every((query) => !query.includes("pullRequest(number: $number)")));
		assert.deepEqual([(await page())[0]?.stage, existsSync(worktree)], ["pr", true]);

		s.repository.pulls = [
			{ ...s.repository.pulls[0]!, state: "MERGED", mergedAt: new Date(Date.now() - 9 * 60_000).toISOString() },
		];
		s.repository.issues.get(1300)!.open = false;
		await look();
		assert.deepEqual([s.machines.ran.length, existsSync(worktree)], [0, true], "not in the first ten minutes");
		s.pass(2 * 60_000);
		await look();
		await host.root(async (ctx) => {
			await eventually(() => s.desk.sessions.every(({ archived }) => archived), "both sessions archived", ctx);
		}, context);
		await aWhile();
		assert.deepEqual([await page(), existsSync(worktree)], [[], false]);
		assert.equal(deleting(s.machines).length, 2);
		assert.equal(asked.filter((query) => query.includes("pullRequest(number: $number)")).length, 1);
	});
	assert.ok(existsSync(join(s.on.repository, "app", "Vendor", "GhosttyKit.xcframework", "BUILD_ID")));
});

it("leaves every version that has shipped as it was", () => {
	const shipped = [BoardKindV1, BoardKindV2, BoardKindV3, BoardKindV4, BoardKindV5].map(({ contract }) => contract);
	assert.deepEqual(
		[...shipped, CodingReports, ReviewReports].map(({ version, fingerprint }) => [version, fingerprint]),
		// As 0.5.0 has them. A list of names that one of them holds must not grow either.
		[
			[1, "8fada8d763400f7e"],
			[2, "d0b4cf21b3eab91c"],
			[3, "2776980faacb24c4"],
			[4, "12337a825cc642a7"],
			[5, "1b1b54370d32f7a2"],
			[2, "9371df2b54089ff4"],
			[1, "0f8e56389e8f57a5"],
		],
	);
});

it("goes on serving a page that holds what 0.5.0 gave it, whose answers don't say which question they are for", () =>
	s.coding(async (ref, ctx) => {
		await s.k.host.root(
			async (inner) => {
				const old = await inner.get(BoardKindV5.contract, { workspace: s.k.pi, thing: s.board });
				await until(old.snapshot!, (now) => now !== null, within("the first look", inner));
				await old.queueIssue!({ issue: 1 }, inner);
				const run = await s.run(ref, 1, "working", ctx);
				await s.report(run.session, 1, { outcome: "blocked", blocker: "Which format?" });
				s.desk.of(run.session).standing = "idle";
				await s.run(ref, 1, "waiting", ctx);
				await old.answerRun!({ issue: 1, answer: "JSON" }, inner);
				await s.run(ref, 1, "working", ctx);
				s.push(run, 50, "a.txt");
				await s.report(run.session, 1, pr(50));
				await until(old.runs!, ([one]) => one?.stage === "pr", within("its pull request", inner));
				s.merged(50, 1);
				await old.refresh!(inner);
				// It goes from the old page's runs once it is cleaned up, and until then its closed issue has no row there.
				await until(old.runs!, ([one]) => one === undefined || one.stage === "stopped", within("its end", inner));
			},
			context,
			{ principal: s.ann },
		);
	}));
