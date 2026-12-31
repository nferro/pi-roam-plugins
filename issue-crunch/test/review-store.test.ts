// What the stores decide whatever the loops believed when they asked: a review's slot, a pull request's way back in one step
// with its run, and that a press is sent to GitHub once. On the stores alone, as the loops act on them.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type EpochMs,
	epochNow,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids, refused } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore, serveCodingStore, type Turn } from "../coding-store.ts";
import { BoardKind, type MergePress } from "../contract.ts";
import { commitOf } from "./fake-github.ts";
import { type StoreFile, storeFile } from "./store-file.ts";

const repo = "acme/app";
const by = ids.person("ann");
const board = ids.thing("board-1", BoardKind);
const stores = defineFacet((host) => {
	serveCodingStore(host);
});
const facts = (head: string, more = {}) =>
	({ head, base: "main", draft: false, conflict: false, checks: "passed", merge: "clean", ...more }) as const;

let file: StoreFile;
before(async () => {
	file = await storeFile();
});
after(() => file.remove());

it("gives a slot to two reviews at once, of all boards, and the next one only once a session is put away", () =>
	file.on(stores, async (host) => {
		const store = await host.get(CodingStore, {}, context);
		const boards = [board, board, ids.thing("board-2", BoardKind)];
		const at = { head: commitOf(1), base: "main" };
		const of = (one: number) => ({ board: boards[one]!, pull: 10 + one });
		for (const one of [0, 1, 2]) {
			await store.askReview({ ...of(one), repo, issue: 0, by, facts: facts(at.head) }, context);
		}
		const begin = (one: number, turn: string) => store.beginReview({ ...of(one), turn, at }, context);
		const all = await Promise.all([begin(0, "a"), begin(1, "b"), begin(2, "c")]);
		assert.deepEqual(
			all.map((review) => review?.pull),
			[10, 11, undefined],
		);
		const session = "s1" as SessionId;
		await store.reviewStep({ ...of(0), event: { kind: "opened", turn: "a", session } }, context);
		const report = { ...at, session, findings: [], checked: "All", byHand: "" };
		await store.reviewReport({ ...of(0), session, report }, context);
		assert.equal(await begin(2, "c"), null, "its session is still there");
		await store.reviewStep({ ...of(0), event: { kind: "wound", turn: "a" } }, context);
		assert.equal((await begin(2, "c"))?.pull, 12);
		for (const { pull, board: where, since } of (await store.reviews.all.page({}, 10, context)).items) {
			await store.forgetReview({ board: where, pull, since: (since + 1) as EpochMs }, context);
			const kept = (await store.reviews.one.page({ board: where, pull }, 1, context)).items;
			assert.equal(kept.length, 1, "not the one that was looked at");
			await store.forgetReview({ board: where, pull, since }, context);
		}
		assert.deepEqual((await store.reviews.all.page({}, 10, context)).items, []);
	}));

it("sends a pull request back in one step with its run, once, however often the same look is told", () =>
	file.on(stores, async (host) => {
		const store = await host.get(CodingStore, {}, context);
		const model = null;
		const place = { machine: "mac" as MachineId, repository: "/app", worktrees: "/wt", atOnce: 1, setup: "" };
		const workplace = { ...place, checks: "", notes: "", model };
		await store.setPlace({ board, repo, workplace, by }, context);
		await store.queue({ board, issue: 1, repo, by }, context);
		const start = { board, issue: 1, turn: "t" as Turn, epic: 0, base: "main", branch: "crunch/1" };
		await store.begin(start, context);
		const session = "s9" as SessionId;
		await store.step({ board, issue: 1, event: { kind: "opened", turn: "t", session } }, context);
		await store.step({ board, issue: 1, event: { kind: "told", turn: "t" } }, context);
		const said = { issue: 1, outcome: "pr", pull: 50, checked: "ok", toCheck: "Nothing" } as const;
		await store.report({ board, session, report: said }, context);
		const broken = { ...facts(commitOf(1), { checks: "failed" }), pull: 50 };
		const found = { lookedAt: epochNow() as EpochMs, pulls: [broken] };
		const tend = () => store.tend({ board, repo, found, quietMs: 0 }, context);
		await Promise.all([tend(), tend(), tend()]);
		const run = async () => (await store.runs.one.page({ board, issue: 1 }, 1, context)).items[0]!;
		const review = async () => (await store.reviews.one.page({ board, pull: 50 }, 1, context)).items[0]!;
		assert.deepEqual([(await run()).stage, (await run()).resume], ["queued", true]);
		assert.equal((await review()).returned, "failed");
		const rounds = async () => (await store.rounds.ofBoard.page({ board }, 10, context)).items;
		assert.deepEqual(await rounds(), [{ issue: 1, findingsBack: 0, fixesBack: 1 }]);
		await store.unqueue({ board, issue: 1 }, context);
		assert.equal((await run()).stage, "pr");
		await tend();
		assert.equal((await run()).stage, "pr", "a person took it from the queue");
		await store.seen({ board, repo, open: [] }, context);
		assert.deepEqual(await rounds(), [], "gone with its run");
	}));

it("lets a press be sent to GitHub once, and nothing older end a newer one", () =>
	file.on(stores, async (host) => {
		const store = await host.get(CodingStore, {}, context);
		const seen: MergePress = {
			pull: 9,
			head: commitOf(9),
			base: "main",
			against: ["unreviewed"],
			skipped: [],
			review: null,
		};
		const pull = {
			...facts(commitOf(9)),
			open: true,
			held: false,
			skipped: [],
			unclear: false,
			defaultBranch: "main",
		};
		const looked = { pull, frozen: false };
		const press = () => store.press({ board, repo, by, seen, looked }, context);
		const send = (of: typeof first) => store.send({ ...of, looked }, context);
		const now = async () => (await store.presses.all.page({}, 10, context)).items[0]!;
		await press();
		await refused(press(), "forbidden", "mergeUnderWay");
		const first = { board, pull: 9, press: (await now()).press };
		assert.deepEqual(await Promise.all([send(first), send(first)]), ["sent", "gone"]);
		await refused(press(), "forbidden", "mergeUnderWay");
		await store.mergesSeen({ board, repo, since: epochNow(), pulls: [], whole: true }, context);
		assert.equal((await now()).stage, "sent", "a look ends none that is under way");
		await store.mergeOver({ ...first, problem: "noAnswer", detail: "" }, context);
		assert.equal(await send(first), "gone");
		await press();
		assert.equal(await send(first), "gone", "the older press");
		await store.mergeOver({ ...first, problem: null, detail: "" }, context);
		assert.equal((await now()).stage, "asked");
		await store.clear({ board }, context);
		assert.equal(await send(first), "gone");
	}));

it("sends no press past a freeze, a review or an agent's work that came before that very step", () =>
	file.on(stores, async (host) => {
		const store = await host.get(CodingStore, {}, context);
		const pull = {
			...facts(commitOf(8)),
			open: true,
			held: false,
			skipped: [],
			unclear: false,
			defaultBranch: "main",
		};
		const looked = { pull, frozen: false };
		const at = { head: commitOf(8), base: "main" };
		const seen: MergePress = { pull: 8, ...at, against: ["unreviewed"], skipped: [], review: null };
		const tried = async (change: () => Promise<unknown>) => {
			await store.press({ board, repo, by, seen, looked }, context);
			const { press } = (await store.presses.all.page({}, 10, context)).items.find((one) => one.seen.pull === 8)!;
			await change();
			await store.send({ board, pull: 8, press, looked }, context);
			return (await store.presses.all.page({}, 10, context)).items.find((one) => one.seen.pull === 8)!.problem;
		};
		assert.equal(await tried(() => store.gate({ board, frozen: true }, context)), "frozen");
		await store.gate({ board, frozen: false }, context);
		const session = "s8" as SessionId;
		const reviewed = async () => {
			await store.askReview({ board, pull: 8, repo, issue: 0, by, facts: facts(at.head) }, context);
			await store.beginReview({ board, pull: 8, turn: "z", at }, context);
			await store.reviewStep({ board, pull: 8, event: { kind: "opened", turn: "z", session } }, context);
			const report = { ...at, session, findings: [], checked: "All", byHand: "" };
			await store.reviewReport({ board, pull: 8, session, report }, context);
		};
		assert.equal(await tried(reviewed), "changed", "though it found nothing");
		await refused(store.press({ board, repo, by, seen, looked }, context), "forbidden", "mergeProblem_changed");
		await store.clear({ board }, context);
	}));
