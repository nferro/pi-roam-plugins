// The one place that gives a run its slot: whatever the loop believed when it asked, the store decides again. On a store
// alone, as the loop would act on its runs.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context, defineFacet, epochNow, type SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids, refused } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore, serveCodingStore, type Turn } from "../coding-store.ts";
import { BoardKind } from "../contract.ts";
import { type StoreFile, storeFile } from "./store-file.ts";

const repo = "acme/app";
const by = ids.person("ann");
const workplace = {
	machine: "mac" as MachineId,
	repository: "/app",
	worktrees: "/wt",
	atOnce: 2,
	setup: "",
	checks: "",
	notes: "",
	model: null,
};

let file: StoreFile;
before(async () => {
	file = await storeFile();
});
after(() => file.remove());

it("gives a slot only to a queued run, while one is free, the queue runs and the board says where to work", () =>
	file.on(
		defineFacet((host) => serveCodingStore(host)),
		async (host) => {
			const store = await host.get(CodingStore, {}, context);
			const board = ids.thing("board-1", BoardKind);
			const begin = (issue: number) =>
				store.begin(
					{ board, issue, turn: `t${issue}` as Turn, epic: 0, base: "main", branch: `crunch/${issue}` },
					context,
				);
			for (const issue of [1, 2, 3, 4]) await store.queue({ board, issue, repo, by }, context);
			assert.equal(await begin(1), null, "nowhere to work");
			await store.setPlace({ board, repo: "acme/site", workplace, by }, context);
			assert.equal(await begin(1), null, "another repository's clone");
			await store.setPlace({ board, repo, workplace, by }, context);
			assert.equal((await begin(1))?.stage, "preparing");
			assert.equal(await begin(1), null, "begun already");
			assert.equal(await begin(9), null, "never queued");
			const trouble = { step: "setup", detail: "" } as const;
			await store.step({ board, issue: 1, event: { kind: "unprepared", turn: "t1", trouble } }, context);
			assert.equal(await begin(2), null, "paused");
			await store.resume({ board }, context);
			const both = await Promise.all([begin(2), begin(3), begin(4)]);
			assert.deepEqual(
				both.map((run) => run?.issue),
				[2, 3, undefined],
			);
			const session = "s2" as SessionId;
			await store.step({ board, issue: 2, event: { kind: "opened", turn: "t2", session } }, context);
			await refused(store.given({ board, issue: 3, session }, context), "forbidden", "notBuilding");
			await store.report({ board, session, report: { issue: 2, outcome: "blocked", blocker: "x" } }, context);
			assert.equal((await begin(4))?.issue, 4, "a report frees its slot");

			// Another board on the same clone: git could not tell its worktree and branch from this one's.
			const other = ids.thing("board-2", BoardKind);
			await store.setPlace({ board: other, repo, workplace: { ...workplace, atOnce: 4 }, by }, context);
			for (const issue of [4, 5]) {
				await store.queue({ board: other, issue, repo, by }, context);
				const branch = `crunch/${issue}`;
				await store.begin({ board: other, issue, turn: "o" as Turn, epic: 0, base: "main", branch }, context);
			}
			const claim = (of: typeof board, issue: number, turn: string) =>
				store.claim({ board: of, issue, turn, branch: `crunch/${issue}` }, context);
			assert.deepEqual(await Promise.all([claim(board, 4, "t4"), claim(other, 4, "o")]), [
				{ kind: "claimed" },
				{ kind: "taken", by: board },
			]);
			assert.equal((await claim(board, 4, "t4")).kind, "claimed", "its own, once more");
			assert.equal((await claim(other, 5, "o")).kind, "claimed");
			assert.equal((await claim(other, 5, "older")).kind, "ended");
		},
	));

it("lets no worktree go while another board has an agent at work on the very same branch", () =>
	file.on(
		defineFacet((host) => serveCodingStore(host)),
		async (host) => {
			const store = await host.get(CodingStore, {}, context);
			const [mine, theirs] = [ids.thing("board-3", BoardKind), ids.thing("board-4", BoardKind)];
			const branch = "crunch/7-a";
			// Two clones of one repository: neither the store nor git can tell for certain that they are apart.
			for (const [board, at] of [
				[mine, workplace],
				[theirs, { ...workplace, repository: "/same", worktrees: "/same-wt" }],
			] as const) {
				await store.setPlace({ board, repo, workplace: at, by }, context);
				await store.queue({ board, issue: 7, repo, by }, context);
				const turn = "t" as Turn;
				await store.begin({ board, issue: 7, turn, epic: 0, base: "main", branch }, context);
				assert.equal((await store.claim({ board, issue: 7, turn, branch }, context)).kind, "claimed");
			}
			const of = { board: mine, issue: 7, orphan: "" };
			const press = { commit: "", print: "p", lookedAt: epochNow() };
			await refused(store.askCleanUp({ ...of, by, press }, context), "forbidden", "remainsBusy");
			await store.step({ board: mine, issue: 7, event: { kind: "stop" } }, context);
			await refused(store.askCleanUp({ ...of, by, press }, context), "forbidden", "remainsBusy");
			const removing = { kind: "removing", mark: "", commit: "" } as const;
			assert.equal(await store.cleanUpStep({ ...of, event: removing }, context), "busy");
			await store.step({ board: theirs, issue: 7, event: { kind: "stop" } }, context);
			assert.equal(await store.cleanUpStep({ ...of, event: removing }, context), "done");
			await refused(store.queue({ board: mine, issue: 7, repo, by }, context), "forbidden", "remainsGoing");
			assert.equal(await store.forgetRemains({ ...of, mark: "other" }, context), "overtaken");
			assert.equal(await store.forgetRemains({ ...of, mark: "" }, context), "done");
			assert.equal(await store.cleanUpStep({ ...of, event: removing }, context), "overtaken", "nothing is left");
			assert.deepEqual((await store.cleanUps.ofBoard.page({ board: mine }, 10, context)).items, []);
			// The board that is deleted takes all it knows along; one that follows another repository does not.
			await store.forget({ board: theirs }, context);
			assert.equal(
				(await store.orphans.ofBoard.page({ board: theirs }, 10, context)).items[0]?.worktree,
				"/same-wt/7",
			);
			await store.clear({ board: theirs }, context);
			assert.deepEqual((await store.orphans.all.page({}, 10, context)).items, []);
		},
	));
