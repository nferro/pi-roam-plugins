// Boards made by version 1 of the plugin: their store opens with today's code and takes triage beside what it had, and a
// page still holding version 1 of the kind goes on working.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, defineFacet, until } from "@earendil-works/pi-roam/v1";
import { ids, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind, BoardKindV1 } from "../contract.ts";
import { issueCrunchServer } from "../facet.ts";
import { issueCrunchPlugin } from "../plugin.ts";
import { BoardStore, serveStore } from "../store.ts";
import { serveTriageStore, TriageStore } from "../triage-store.ts";
import { FakeDesk } from "./fake-desk.ts";
import { FakeRepository } from "./fake-github.ts";
import { type StoreFile, storeFile } from "./store-file.ts";
import { StoreV1, versionOne } from "./version-1.ts";

const board = ids.thing("board-1", BoardKind);
const url = "https://github.com/acme/app/issues/1";
const snapshot = {
	repo: "acme/app",
	defaultBranch: "main",
	issues: [
		{ number: 1, title: "Epic", url, labels: [], blockedBy: 0 },
		{ number: 2, title: "Part", url, labels: ["ready-for-agent"], parent: 1, blockedBy: 1 },
	],
	pulls: [
		{
			number: 3,
			title: "Do it (#2)",
			url,
			draft: false,
			held: true,
			base: "epic",
			conflict: true,
			checks: "running" as const,
			issues: [2],
		},
	],
	epics: [{ number: 1, title: "Epic", url, open: true, total: 2, closed: 1 }],
	landed: [{ issue: 2, pull: 3, url, branch: "epic", inDefault: false }],
};

let file: StoreFile;
before(async () => {
	file = await storeFile();
});
after(() => file.remove());

it("opens the store version 1 wrote, reads it whole, and keeps triage beside it", async () => {
	await file.on(versionOne, async (host) => {
		await (await host.get(StoreV1, {}, context)).put({ board, problem: "limited", snapshot }, context);
	});
	const today = defineFacet((host) => {
		serveStore(host);
		serveTriageStore(host);
	});
	const by = ids.person("ann");
	await file.on(today, async (host) => {
		const boards = await host.get(BoardStore, {}, context);
		const [row] = (await boards.boards.one.page({ board }, 1, context)).items;
		assert.deepEqual([row?.repo, row?.freshness.problem], ["acme/app", "limited"]);
		assert.deepEqual((await boards.snapshots.one.page({ board }, 1, context)).items, [snapshot]);
		const triage = await host.get(TriageStore, {}, context);
		assert.deepEqual((await triage.issues.ofBoard.page({ board }, 10, context)).items, []);
		assert.equal(await triage.queue({ board, repo: "acme/app", by, issues: [{ number: 2 }] }, context), 1);
	});
	// And once more, with both in it.
	await file.on(today, async (host) => {
		const triage = await host.get(TriageStore, {}, context);
		const [one] = (await triage.issues.ofBoard.page({ board }, 10, context)).items;
		assert.deepEqual([one?.triaged.issue, one?.triaged.stage], [2, "queued"]);
	});
});

it("goes on serving a page that holds version 1 of the kind", async () => {
	const repository = new FakeRepository([{ number: 1 }]);
	const server = issueCrunchServer(repository.github, () => new FakeDesk());
	const root = fileURLToPath(new URL("../", import.meta.url));
	const k = await kindServer({ name: issueCrunchPlugin.name, root, server }, BoardKind, context);
	try {
		const ann = await k.person("Ann");
		const thing = await k.thingIn(k.pi, "Issues", { repo: "acme/app" });
		await k.host.root(
			async (ctx) => {
				const old = await ctx.get(BoardKindV1.contract, { workspace: k.pi, thing });
				await until(old.snapshot!, (now) => now?.issues.length === 1, within("the first look", ctx));
				await old.refresh!(ctx);
				await old.setRepo!({ repo: "acme/site" }, ctx);
				await until(old.repo!, (repo) => repo === "acme/site", within("the other repository", ctx));
			},
			context,
			{ principal: ann },
		);
	} finally {
		await k.close();
	}
});
