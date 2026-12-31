// A press covers what the person saw and nothing more, up to the very step that sends it: another report, another freeze or
// another role in between ends it.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { type Ctx, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { refused, within } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore } from "../coding-store.ts";
import { BoardStore } from "../store.ts";
import { aWhile, type Board, blocking, ReviewStage, remark } from "./review-stage.ts";

let s: ReviewStage;
beforeEach(async () => {
	s = new ReviewStage();
	await s.open();
});
afterEach(() => s.close());

const merges = () => s.repository.writes.filter(({ name }) => name === "mergePullRequest").length;
const problem = async (ref: Board, ctx: Ctx<PiRoamPrincipal>) =>
	(await until(ref.merges!, ([one]) => one?.stage === "refused", within("a refusal", ctx)))[0]!.problem;

/** Puts pull request 9 at a new commit, `file`; answers it. */
function push(file: string): string {
	s.on.commitTo(file, `${file}.txt`);
	const commit = s.on.pull(9, file);
	s.pull(9, { commit });
	return commit;
}

/** Has pull request 9 reviewed at commit `a` with a finding, moved on to `b`, and being checked again. */
async function outdated(ref: Board, ctx: Ctx<PiRoamPrincipal>) {
	const first = push("a");
	await s.look(ref, ctx);
	await ref.reviewPull!({ pull: 9 }, ctx);
	const before = await s.reviewer(ref, 9, ctx);
	await s.reviewed(before.session, 9, first, [blocking], { byHand: "Open a note." });
	await s.review(ref, 9, "reviewed", ctx);
	const head = push("b");
	await s.look(ref, ctx);
	await ref.reviewPull!({ pull: 9 }, ctx);
	return { head, reviewer: await s.reviewer(ref, 9, ctx, before) };
}

it("refuses a press over a report that came after it, though it says no more in kind than the one that was shown", () =>
	s.coding(async (ref, ctx) => {
		const { head, reviewer } = await outdated(ref, ctx);
		const press = s.press(ref, 9);
		assert.deepEqual(press.against, ["outdated", "blocking"]);
		s.repository.reading = async () => {
			s.repository.reading = async () => {};
			const worse = { ...blocking, wrong: "It deletes every note." };
			await s.reviewed(reviewer.session, 9, head, [worse], { byHand: "Look for your notes." });
		};
		await ref.mergePull!(press, ctx);
		assert.equal(await problem(ref, ctx), "changed");
		assert.equal(merges(), 0);
	}));

it("refuses it at once when the report is there already, and also when that found nothing", () =>
	s.coding(async (ref, ctx) => {
		const { head, reviewer } = await outdated(ref, ctx);
		const press = s.press(ref, 9);
		await s.reviewed(reviewer.session, 9, head, [remark]);
		await refused(ref.mergePull!(press, ctx), "forbidden", "mergeProblem_changed");
		await s.review(ref, 9, "reviewed", ctx);
		await ref.mergePull!(s.press(ref, 9), ctx);
		await until(ref.merges!, ([one]) => one === undefined || one.stage === "done", within("the merge", ctx));
		await aWhile();
		assert.equal(merges(), 1);
	}));

it("refuses a press when the branch is frozen while the person's role is asked, or GitHub", async () => {
	for (const during of ["role", "GitHub"]) {
		await s.asAnn(async (ref, ctx) => {
			await ref.setFrozen!({ frozen: false }, ctx);
			push(during);
			await s.look(ref, ctx);
			const press = s.press(ref, 9);
			const freeze = async () => {
				s.desk.beforeMayMerge = async () => {};
				s.repository.reading = async () => {};
				await ref.setFrozen!({ frozen: true }, ctx);
			};
			if (during === "role") s.desk.beforeMayMerge = freeze;
			else s.repository.reading = freeze;
			await ref.mergePull!(press, ctx);
			await until(ref.merges!, ([one]) => one?.stage === "refused" && one.head === press.head, within(during, ctx));
			assert.equal(ref.merges!.value[0]!.problem, "frozen", during);
			assert.equal(merges(), 0);
		});
	}
});

/** What the board shows as its freeze, and what its merges go by. */
async function freezes(ctx: Ctx<PiRoamPrincipal>): Promise<readonly [boolean, boolean]> {
	const of = { board: s.board };
	const boards = await s.k.host.get(BoardStore, {}, ctx);
	const coding = await s.k.host.get(CodingStore, {}, ctx);
	const [frozen = false] = (await boards.freezes.one.page(of, 1, ctx)).items;
	const [gate = false] = (await coding.gates.one.page(of, 1, ctx)).items;
	return [frozen, gate];
}

it("merges nothing into a branch that overlapping switches leave frozen while GitHub is asked", () =>
	s.asAnn(async (ref, ctx) => {
		for (const [at, order] of [
			[true, false],
			[false, true],
			[true, false, true],
			[false, true, false, true],
			[true, true, false],
		].entries()) {
			await ref.setFrozen!({ frozen: false }, ctx);
			push(`c${at}`);
			await s.look(ref, ctx);
			const press = s.press(ref, 9);
			let after: readonly [boolean, boolean] = [false, false];
			s.repository.reading = async () => {
				s.repository.reading = async () => {};
				await Promise.all(order.map((frozen) => ref.setFrozen!({ frozen }, ctx)));
				after = await freezes(ctx);
			};
			const before = merges();
			await ref.mergePull!(press, ctx);
			const over = (stage: string) => stage === "refused" || stage === "done";
			await until(ref.merges!, ([one]) => one === undefined || over(one.stage), within(`${order}`, ctx));
			await aWhile();
			assert.equal(after[0], after[1], `${order}: the board and its merges say the same`);
			assert.equal(merges() - before, after[0] ? 0 : 1, `${order}`);
		}
	}));

it("says the same of the freeze after another name for the repository overlaps a switch", () =>
	s.asAnn(async (ref, ctx) => {
		for (const [at, frozen] of [true, false, true].entries()) {
			const name = () => ref.setRepo!({ repo: `acme/app${at}` }, ctx);
			const freeze = () => ref.setFrozen!({ frozen }, ctx);
			await Promise.all(at === 1 ? [freeze(), name()] : [name(), freeze()]);
			const [board, gate] = await freezes(ctx);
			assert.equal(gate, board, `${at}`);
		}
	}));

it("goes by the board's freeze again after a server that ended in the middle of a switch", async () => {
	push("d");
	await s.asAnn(async (ref, ctx) => {
		await s.look(ref, ctx);
		// Told to the merges, and the server ended before the board heard of it.
		await (await s.k.host.get(CodingStore, {}, ctx)).gate({ board: s.board, frozen: true }, ctx);
	});
	await s.k.reload();
	await s.asAnn(async (ref, ctx) => {
		let now = await freezes(ctx);
		const waiting = within("the gate", ctx);
		while (now[1]) {
			waiting.abortSignal?.throwIfAborted();
			await aWhile();
			now = await freezes(ctx);
		}
		await ref.mergePull!(s.press(ref, 9), ctx);
		await until(ref.merges!, ([one]) => one === undefined || one.stage === "done", within("the merge", ctx));
	});
});

it("takes a press after a switch that failed halfway, which no restart followed", () =>
	s.asAnn(async (ref, ctx) => {
		push("e");
		await s.look(ref, ctx);
		await (await s.k.host.get(CodingStore, {}, ctx)).gate({ board: s.board, frozen: true }, ctx);
		await ref.mergePull!(s.press(ref, 9), ctx);
		await until(ref.merges!, ([one]) => one === undefined || one.stage === "done", within("the merge", ctx));
		assert.deepEqual(await freezes(ctx), [false, false]);
	}));
