// Boards made by versions 0.6.0 to 0.6.3 of the plugin (version 6 of the kind): their store opens with today's code as it was, with
// no coordinator and no merge seen. A page or a session that still holds what 0.6.3 gave it goes on working.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, defineFacet, type SessionId, until } from "@earendil-works/pi-roam/v1";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore, serveCodingStore } from "../coding-store.ts";
import {
	BoardKind,
	BoardKindV1,
	BoardKindV2,
	BoardKindV3,
	BoardKindV4,
	BoardKindV5,
	BoardKindV6,
	CodingReports,
	ReviewReports,
	TriageReports,
} from "../contract.ts";
import { CoordinatorStore, serveCoordinatorStore } from "../coordinator-store.ts";
import { itemsOf, shownRemains } from "../remains.ts";
import { ReviewStage } from "./review-stage.ts";
import { type StoreFile, storeFile } from "./store-file.ts";
import { CodingV6, versionSix } from "./version-6.ts";

const board = ids.thing("board-1", BoardKind);
const by = ids.person("ann");

let file: StoreFile;
before(async () => {
	file = await storeFile();
});
after(() => file.remove());

let s: ReviewStage;
beforeEach(async () => {
	s = new ReviewStage();
	await s.open();
});
afterEach(() => s.close());

it("opens the store 0.6.3 wrote as it was, and has room for a coordinator and merges beside it", async () => {
	const at = Date.UTC(2026, 11, 30);
	const of = { board, issue: 1300, orphan: "o1" };
	const place = { machine: "mac", repository: "/app", worktree: "/wt/1300", branch: "crunch/1300" };
	const orphan = { ...of, ...place, repo: "acme/app", by, setter: by, worked: true };
	const clean = {
		...{ ...of, mark: "m1", stage: "idle", by, reported: 1330, checkedAt: at, commit: "", cut: false, press: null },
		pull: { number: 1330, merged: true, head: "c1", branch: "crunch/1300", at },
		why: [{ kind: "ignored", count: 1, names: ["ledger.csv"], detail: "" }],
	};
	const session = "s1" as SessionId;
	await file.on(versionSix, async (host) => {
		const rows = { orphans: [orphan], cleanUps: [clean], sessions: [{ ...of, session }] };
		await (await host.get(CodingV6, {}, context)).put(rows, context);
	});
	const today = defineFacet((host) => {
		serveCodingStore(host);
		serveCoordinatorStore(host);
	});
	for (const isSecond of [false, true]) {
		await file.on(today, async (host) => {
			const coding = await host.get(CodingStore, {}, context);
			const coordinators = await host.get(CoordinatorStore, {}, context);
			const orphans = (await coding.orphans.ofBoard.page({ board }, 10, context)).items;
			const cleanUps = (await coding.cleanUps.ofBoard.page({ board }, 10, context)).items;
			assert.deepEqual([orphans, cleanUps], [[orphan], [clean]]);
			assert.deepEqual((await coding.runSessions.ofRun.page(of, 10, context)).items, [session]);
			const [item] = itemsOf(
				[],
				orphans,
				cleanUps,
				() => undefined,
				() => false,
			);
			assert.deepEqual(shownRemains(item!, at)?.why, clean.why);
			const [row] = (await coordinators.coordinators.one.page({ board }, 1, context)).items;
			assert.deepEqual((await coding.merged.ofBoard.page({ board }, 10, context)).items, []);
			// What today's code adds is there after another restart.
			assert.equal(row?.turn, isSecond ? "t1" : undefined);
			if (!isSecond) {
				const old = "" as SessionId;
				await coordinators.begin({ board, repo: "acme/app", turn: "t1", by, old }, context);
			}
		});
	}
});

it("leaves every version that has shipped as it was", () => {
	const shipped = [BoardKindV1, BoardKindV2, BoardKindV3, BoardKindV4, BoardKindV5, BoardKindV6];
	assert.deepEqual(
		[...shipped.map(({ contract }) => contract), CodingReports, ReviewReports, TriageReports].map(
			({ version, fingerprint }) => [version, fingerprint],
		),
		// As 0.6.3 has them. A list of names that one of them holds must not grow either.
		[
			[1, "8fada8d763400f7e"],
			[2, "d0b4cf21b3eab91c"],
			[3, "2776980faacb24c4"],
			[4, "12337a825cc642a7"],
			[5, "1b1b54370d32f7a2"],
			[6, "3fba5749e39dee8e"],
			[2, "9371df2b54089ff4"],
			[1, "0f8e56389e8f57a5"],
			[1, "d5b393e3a305db8e"],
		],
	);
	assert.equal(BoardKind.contract.version, 7);
});

it("goes on serving a page that holds what 0.6.3 gave it, beside one with a coordinator", () =>
	s.coding(async (ref, ctx) => {
		await s.k.host.root(
			async (inner) => {
				const old = await inner.get(BoardKindV6.contract, { workspace: s.k.pi, thing: s.board });
				await until(old.snapshot!, (now) => now !== null, within("the first look", inner));
				await ref.openCoordinator!({}, ctx);
				await old.queueIssue!({ issue: 1 }, inner);
				const run = await s.run(ref, 1, "working", ctx);
				await s.report(run.session, 1, { outcome: "blocked", blocker: "Which format?" });
				s.desk.of(run.session).standing = "idle";
				const { since } = await s.run(ref, 1, "waiting", ctx);
				await old.answerRun!({ issue: 1, answer: "JSON", since }, inner);
				await until(old.runs!, ([one]) => one?.stage === "working", within("its answer", inner));
				assert.deepEqual(old.remains!.value, []);
				assert.equal("coordinator" in old, false);
			},
			context,
			{ principal: s.ann },
		);
	}));
