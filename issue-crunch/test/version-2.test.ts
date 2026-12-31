// Boards and triage made by version 0.2.0 of the plugin (version 2 of the kind): their store opens with today's code as it
// was, takes a freeze and a person's own verdict beside it, and a page still holding version 2 goes on working.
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
import { ids, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind, BoardKindV2 } from "../contract.ts";
import { issueCrunchServer } from "../facet.ts";
import { GitHubFailed } from "../github.ts";
import { issueCrunchPlugin } from "../plugin.ts";
import { BoardStore, serveStore } from "../store.ts";
import { type BatchId, serveTriageStore, TriageStore, withOwn } from "../triage-store.ts";
import { FakeDesk } from "./fake-desk.ts";
import { FakeRepository, pullNode } from "./fake-github.ts";
import { type StoreFile, storeFile } from "./store-file.ts";
import { StoreV1, versionOne } from "./version-1.ts";
import { TriageStoreV2, triageOfVersionTwo } from "./version-2.ts";

const board = ids.thing("board-1", BoardKind);
const repo = "acme/app";
const snapshot = { repo, defaultBranch: "main", issues: [], pulls: [], epics: [], landed: [] };
const at = (ms: number) => ms as EpochMs;
const session = "s1" as SessionId;
const found = (verdict: string, more: object = {}) => ({
	verdict,
	evidence: "src/a.ts:1",
	confidence: "high",
	session,
	...more,
});
const issue = (number: number, stage: string, more: object = {}) => ({
	board,
	issue: number,
	repo,
	batch: "b1",
	stage,
	first: null,
	second: null,
	trouble: "none",
	session: "" as SessionId,
	chosen: "first",
	comment: "",
	problem: "none",
	since: at(0),
	...more,
});
const ISSUES = [
	issue(1, "judged", { first: found("done"), second: found("decision", { question: "Which?" }), problem: "denied" }),
	issue(2, "stalled", { trouble: "stalled", session }),
	issue(3, "applied", { first: found("done"), second: found("device"), chosen: "second", since: at(5) }),
	issue(4, "applied", { first: found("duplicate", { duplicateOf: 9 }), comment: "Closing…", since: at(5) }),
	issue(5, "queued", { batch: "b2" }),
];
const BATCH = {
	batch: "b2",
	board,
	repo,
	look: "first",
	attempt: 1,
	by: ids.person("ann"),
	issues: [5],
	running: false,
	session: "" as SessionId,
	before: "",
	judge: "",
	briefedAt: at(0),
	heardAt: at(0),
	remindedAt: at(0),
};
const MODELS = { first: { provider: "acme", model: "MiniMax-M4", thinking: "high" }, second: null };

let file: StoreFile;
before(async () => {
	file = await storeFile();
});
after(() => file.remove());

it("opens the store 0.2.0 wrote, reads it whole, and keeps a freeze and a person's verdict beside it", async () => {
	await file.on(versionOne, async (host) => {
		await (await host.get(StoreV1, {}, context)).put({ board, problem: "none", snapshot }, context);
	});
	await file.on(triageOfVersionTwo, async (host) => {
		const rows = { issues: ISSUES, batches: [BATCH], models: [{ board, ...MODELS }] };
		await (await host.get(TriageStoreV2, {}, context)).put(rows, context);
	});
	const today = defineFacet((host) => {
		serveStore(host);
		serveTriageStore(host);
	});
	const own = { verdict: "duplicate", evidence: "Same crash.", duplicateOf: 4 } as const;
	await file.on(today, async (host) => {
		const boards = await host.get(BoardStore, {}, context);
		assert.deepEqual((await boards.snapshots.one.page({ board }, 1, context)).items, [snapshot]);
		assert.deepEqual((await boards.freezes.one.page({ board }, 1, context)).items, [], "nobody froze it");
		const triage = await host.get(TriageStore, {}, context);
		const { items } = await triage.issues.ofBoard.page({ board }, 10, context);
		assert.deepEqual(
			items.map(({ triaged, comment }) => ({ ...triaged, comment })),
			ISSUES.map(({ board: _board, repo: _repo, batch: _batch, since: _since, ...one }) => ({ ...one, own: null })),
		);
		assert.deepEqual((await triage.batches.all.page({}, 10, context)).items, [{ ...BATCH, batch: "b2" as BatchId }]);
		assert.deepEqual((await triage.models.one.page({ board }, 1, context)).items, [MODELS]);

		await boards.freeze({ board, frozen: true }, context);
		const comment = "Closing as not planned: #4 covers this.\n\nSame crash.";
		await triage.applyOwn({ board, issue: 2, own, comment, defaultBranch: "main" }, context);
	});
	// And once more, with both in it.
	await file.on(today, async (host) => {
		const boards = await host.get(BoardStore, {}, context);
		assert.deepEqual((await boards.freezes.one.page({ board }, 1, context)).items, [true]);
		const triage = await host.get(TriageStore, {}, context);
		const [row] = (await triage.issues.applying.page({}, 1, context)).items;
		const owns = (await triage.owns.ofBoard.page({ board }, 10, context)).items;
		assert.deepEqual(withOwn(row!.triaged, owns).own, own);
		assert.equal(row!.triaged.trouble, "stalled", "what the agents came to stays beside it");
		await boards.clear({ board }, context);
		await triage.clear({ board }, context);
		assert.deepEqual((await boards.freezes.one.page({ board }, 1, context)).items, []);
		assert.deepEqual((await triage.owns.ofBoard.page({ board }, 10, context)).items, []);
	});
});

it("goes on serving a page that holds version 2 of the kind, with a person's verdict where the first look's was", async () => {
	const repository = new FakeRepository([{ number: 1 }]);
	repository.pulls = [pullNode(10)];
	const desk = new FakeDesk();
	const server = issueCrunchServer(repository.github, () => desk, { everyMs: 20, settleMs: 0 });
	const root = fileURLToPath(new URL("../", import.meta.url));
	const k = await kindServer({ name: issueCrunchPlugin.name, root, server }, BoardKind, context);
	try {
		const ann = await k.person("Ann");
		const thing = await k.thingIn(k.pi, "Issues", { repo });
		await k.host.root(
			async (ctx) => {
				const old = await ctx.get(BoardKindV2.contract, { workspace: k.pi, thing });
				const now = await ctx.get(BoardKind.contract, { workspace: k.pi, thing });
				await until(old.snapshot!, (seen) => seen?.issues.length === 1, within("the first look", ctx));
				await old.startTriage!({ issues: [1] }, ctx);
				await until(old.triaged!, ([one]) => one?.stage === "judging", within("its session", ctx));
				// The fake tells nobody when it makes one.
				while (desk.sessions[0] === undefined) await new Promise((resolve) => setTimeout(resolve, 5));
				desk.sessions[0]!.standing = "stopped";
				await until(old.triaged!, ([one]) => one?.stage === "stalled", within("its end", ctx));
				repository.before = async () => {
					throw new GitHubFailed("denied", "may not");
				};
				await now.applyOwnVerdict!({ issue: 1, verdict: "device", evidence: "", comment: "" }, ctx);
				const [one] = await until(old.triaged!, ([seen]) => seen?.problem === "denied", within("its end", ctx));
				assert.deepEqual([one?.chosen, one?.first?.verdict, one?.second], ["first", "device", null]);
				assert.equal("own" in one!, false);
				await old.dismissVerdict!({ issue: 1 }, ctx);
				await until(old.triaged!, ({ length }) => length === 0, within("the dismissal", ctx));
			},
			context,
			{ principal: ann },
		);
	} finally {
		await k.close();
	}
});
