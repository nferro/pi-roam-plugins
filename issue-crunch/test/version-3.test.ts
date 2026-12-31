// Boards and triage made by version 0.3.0 of the plugin (version 3 of the kind): their store opens with today's code as it
// was and takes coding agents beside it, and a page still holding version 3 goes on working.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type EpochMs,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore, serveCodingStore, type Turn } from "../coding-store.ts";
import { BoardKind, BoardKindV3 } from "../contract.ts";
import { issueCrunchServer } from "../facet.ts";
import { issueCrunchPlugin } from "../plugin.ts";
import { BoardStore, serveStore } from "../store.ts";
import { serveTriageStore, TriageStore, withOwn } from "../triage-store.ts";
import { FakeDesk } from "./fake-desk.ts";
import { FakeRepository } from "./fake-github.ts";
import { FakeMachines } from "./fake-machines.ts";
import { type StoreFile, storeFile } from "./store-file.ts";
import { StoreV1, versionOne } from "./version-1.ts";
import { TriageStoreV2, triageOfVersionTwo } from "./version-2.ts";
import { FreezesV3, OwnsV3, versionThree } from "./version-3.ts";

const board = ids.thing("board-1", BoardKind);
const repo = "acme/app";
const snapshot = { repo, defaultBranch: "main", issues: [], pulls: [], epics: [], landed: [] };
const session = "s1" as SessionId;
const found = { verdict: "ready", evidence: "src/a.ts:1", confidence: "high", session };
const ISSUE = {
	board,
	issue: 7,
	repo,
	batch: "b1",
	stage: "judged",
	first: found,
	second: null,
	trouble: "none",
	session: "" as SessionId,
	chosen: "own",
	comment: "Closing…",
	problem: "denied",
	since: 5 as EpochMs,
};
const OWN = { verdict: "duplicate", evidence: "Same crash.", duplicateOf: 4 };

let file: StoreFile;
before(async () => {
	file = await storeFile();
});
after(() => file.remove());

it("opens the store 0.3.0 wrote, reads it whole, and keeps coding agents' runs beside it", async () => {
	await file.on(versionOne, async (host) => {
		await (await host.get(StoreV1, {}, context)).put({ board, problem: "none", snapshot }, context);
	});
	await file.on(triageOfVersionTwo, async (host) => {
		await (await host.get(TriageStoreV2, {}, context)).put({ issues: [ISSUE], batches: [], models: [] }, context);
	});
	await file.on(versionThree, async (host) => {
		await (await host.get(FreezesV3, {}, context)).freeze({ board, frozen: true }, context);
		await (await host.get(OwnsV3, {}, context)).own([{ board, issue: 7, own: OWN }], context);
	});
	const today = defineFacet((host) => {
		serveStore(host);
		serveTriageStore(host);
		serveCodingStore(host);
	});
	const by = ids.person("ann");
	const workplace = {
		machine: "mac" as MachineId,
		repository: "/app",
		worktrees: "/wt",
		atOnce: 1,
		setup: "",
		checks: "",
		notes: "",
		model: null,
	};
	await file.on(today, async (host) => {
		const boards = await host.get(BoardStore, {}, context);
		assert.deepEqual((await boards.snapshots.one.page({ board }, 1, context)).items, [snapshot]);
		assert.deepEqual((await boards.freezes.one.page({ board }, 1, context)).items, [true]);
		const triage = await host.get(TriageStore, {}, context);
		const [row] = (await triage.issues.ofBoard.page({ board }, 10, context)).items;
		const owns = (await triage.owns.ofBoard.page({ board }, 10, context)).items;
		const { own, first, problem, stage } = withOwn(row!.triaged, owns);
		assert.deepEqual({ own, first, problem, stage }, { own: OWN, first: found, problem: "denied", stage: "judged" });

		const coding = await host.get(CodingStore, {}, context);
		assert.deepEqual((await coding.runs.all.page({}, 10, context)).items, []);
		assert.deepEqual((await coding.places.all.page({}, 10, context)).items, []);
		await coding.setPlace({ board, repo, workplace, by }, context);
		await coding.queue({ board, issue: 7, repo, by }, context);
		await coding.queue({ board, issue: 8, repo, by }, context);
		const start = { board, epic: 0, base: "main", branch: "crunch/7" };
		// Of two starts at once, one gets the slot.
		const begun = await Promise.all(
			[7, 8].map((issue) => coding.begin({ ...start, issue, turn: `t${issue}` as Turn }, context)),
		);
		assert.deepEqual(
			begun.map((run) => run?.issue),
			[7, undefined],
		);
	});
	// And once more, with a run in it.
	await file.on(today, async (host) => {
		const coding = await host.get(CodingStore, {}, context);
		const runs = (await coding.runs.ofBoard.page({ board }, 10, context)).items;
		assert.deepEqual(
			runs.map(({ issue, stage, worktree }) => [issue, stage, worktree]),
			[
				[7, "preparing", "/wt/7"],
				[8, "queued", ""],
			],
		);
		assert.deepEqual((await coding.places.one.page({ board }, 1, context)).items, [
			{ board, repo, workplace, by, paused: 0 },
		]);
		await coding.clear({ board }, context);
		assert.deepEqual((await coding.runs.all.page({}, 10, context)).items, []);
		assert.deepEqual((await coding.places.all.page({}, 10, context)).items, []);
	});
});

it("goes on serving a page that holds version 3 of the kind", async () => {
	const repository = new FakeRepository([{ number: 1 }]);
	const server = issueCrunchServer(
		repository.github,
		() => new FakeDesk(),
		{ everyMs: 20, settleMs: 0 },
		() => new FakeMachines(),
	);
	const root = fileURLToPath(new URL("../", import.meta.url));
	const k = await kindServer({ name: issueCrunchPlugin.name, root, server }, BoardKind, context);
	try {
		const ann = await k.person("Ann");
		const thing = await k.thingIn(k.pi, "Issues", { repo });
		await k.host.root(
			async (ctx) => {
				const old = await ctx.get(BoardKindV3.contract, { workspace: k.pi, thing });
				await until(old.snapshot!, (now) => now?.issues.length === 1, within("the first look", ctx));
				await old.setFrozen!({ frozen: true }, ctx);
				await until(old.frozen!, (now) => now, within("the freeze", ctx));
				await old.startTriage!({ issues: [1] }, ctx);
				await until(old.triaged!, ([one]) => one?.stage === "judging", within("its session", ctx));
			},
			context,
			{ principal: ann },
		);
	} finally {
		await k.close();
	}
});
