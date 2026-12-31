// What a pull request keeps on its way between its agent, its reviewers and a person: a person's answer, the branch a person
// gave it, the count of its rounds, a review worth that name, and no session left behind.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { refused, within } from "@earendil-works/pi-roam/v1/testing";
import { aWhile, type Board, blocking, eventually, pr, ReviewStage } from "./review-stage.ts";

let s: ReviewStage;
beforeEach(async () => {
	s = new ReviewStage();
	await s.open();
});
afterEach(() => s.close());

/** Has pull request 50 of issue 1 sent back for a finding; answers its run and session, at work on it. */
async function returned(ref: Board, ctx: Ctx<PiRoamPrincipal>) {
	const { its, commit, run } = await s.opened(ref, 1, 50, ctx);
	const reviewer = await s.reviewer(ref, 50, ctx);
	await s.reviewed(reviewer.session, 50, commit, [blocking]);
	await s.run(ref, 1, "working", ctx);
	return { its, commit, run, reviewer };
}

/** Puts pull request 50 into `epic`, as a person does on GitHub. */
function retarget(): void {
	s.on.commitTo("epic", "epic.txt");
	const { headRefName: head, headRefOid: commit, body } = s.repository.pulls.find(({ number }) => number === 50)!;
	s.pull(50, { head, commit, body, base: "epic" });
}

it("keeps a person's answer that did not reach its agent: Send back again is refused, Queue again delivers it", () =>
	s.coding(async (ref, ctx) => {
		const { its, run } = await returned(ref, ctx);
		await s.report(run.session, 1, { outcome: "blocked", blocker: "Which format?" });
		its.standing = "idle";
		await s.run(ref, 1, "waiting", ctx);
		s.machines.before = async () => {
			throw new Error("the machine is away");
		};
		await s.answer(ref, 1, "Take JSON.", ctx);
		await s.run(ref, 1, "failed", ctx);
		await refused(s.sendBack(ref, 50, "", ctx), "forbidden", "noSendBack");
		s.machines.before = async () => {};
		await ref.queueIssue!({ issue: 1 }, ctx);
		await ref.resumeQueue!({}, ctx);
		await s.run(ref, 1, "working", ctx);
		assert.match(its.told.at(-1)!.text, /Take JSON\./);
	}));

describe("a session that is gone while its pull request is back", () => {
	/** Has the agent of the returned pull request 50 ask something, and its session go. */
	const asking = async (ref: Board, ctx: Ctx<PiRoamPrincipal>) => {
		const { its, run } = await returned(ref, ctx);
		await s.report(run.session, 1, { outcome: "blocked", blocker: "Which format?" });
		await s.run(ref, 1, "waiting", ctx);
		its.standing = "gone";
		return run;
	};

	it("leaves the next one both what was found and the person's answer", () =>
		s.coding(async (ref, ctx) => {
			const run = await asking(ref, ctx);
			await s.answer(ref, 1, "Take JSON.", ctx);
			const next = await s.run(ref, 1, ({ stage, session }) => stage === "working" && session !== run.session, ctx);
			const text = s.desk.of(next.session).told[0]!.text;
			assert.match(text, /Which format\?[\s\S]*Take JSON\./);
			assert.ok(text.includes(JSON.stringify(blocking)));
		}));

	it("keeps the answer when the next one can't be made, and gives it once queued again", () =>
		s.coding(async (ref, ctx) => {
			const run = await asking(ref, ctx);
			s.desk.beforeTell = async () => {
				throw new Error("no answer");
			};
			await s.answer(ref, 1, "Take JSON.", ctx);
			const failed = await s.run(ref, 1, "failed", ctx);
			assert.notEqual(failed.session, run.session, "one was made, and never told");
			s.desk.beforeTell = async () => {};
			await s.look(ref, ctx);
			await ref.queueIssue!({ issue: 1 }, ctx);
			await ref.resumeQueue!({}, ctx);
			const next = await s.run(ref, 1, "working", ctx);
			assert.match(s.desk.of(next.session).told[0]!.text, /Take JSON\./);
		}));
});

it("tells no agent to go on with a pull request that closed while it waited in the queue", async () => {
	s.atOnce = 1;
	await s.coding(async (ref, ctx) => {
		await ref.queueIssue!({ issue: 1 }, ctx);
		const run = await s.run(ref, 1, "working", ctx);
		const its = s.desk.of(run.session);
		// It takes the slot as soon as #1 reports, so what comes back has to wait.
		await ref.queueIssue!({ issue: 2 }, ctx);
		s.push(run, 50, "a.txt", { checks: "PENDING" });
		await s.report(run.session, 1, pr(50));
		const busy = await s.run(ref, 2, "working", ctx);
		s.change(50, { mergeable: "CONFLICTING" });
		await s.look(ref, ctx);
		await s.run(ref, 1, "queued", ctx);
		s.change(50, { state: "CLOSED" });
		await s.report(busy.session, 2, { outcome: "blocked", blocker: "x" });
		await s.run(ref, 1, "pr", ctx);
		await aWhile();
		assert.equal(its.told.length, 1);
	});
});

it("makes no reviewer for a person who lost the machine while Pi said which models there are", () =>
	s.coding(async (ref, ctx) => {
		const offers = s.desk.offers.bind(s.desk);
		s.machines.after = async (argv) => {
			if (!argv.includes("refs/pull/50/head")) return;
			s.desk.offers = () => {
				s.machines.barred.add(s.ann.person);
				return offers();
			};
		};
		await s.opened(ref, 1, 50, ctx);
		assert.equal((await s.review(ref, 50, "failed", ctx)).trouble?.step, "queuer");
		assert.equal(s.desk.sessions.length, 1);
	}));

describe("a pull request that a person put into another branch", () => {
	it("is taken from its agent with that branch, which it is told of and told to leave alone", () =>
		s.coding(async (ref, ctx) => {
			const { its, commit, run } = await s.opened(ref, 1, 50, ctx);
			retarget();
			const reviewer = await s.reviewer(ref, 50, ctx);
			await assert.rejects(s.reviewed(reviewer.session, 50, commit, [blocking]), /goes into another branch now/);
			reviewer.standing = "idle";
			const next = await s.reviewer(ref, 50, ctx, reviewer);
			await s.reviewed(next.session, 50, commit, [blocking]);
			await s.run(ref, 1, "working", ctx);
			assert.match(its.told[1]!.text, /goes into `epic`[\s\S]*Never change that/);
			await s.report(run.session, 1, pr(50, "Fixed."));
			assert.equal((await s.run(ref, 1, "pr", ctx)).base, "epic");
		}));

	it("while its agent works is refused once, with the branch it goes into now, and then taken", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await returned(ref, ctx);
			retarget();
			await assert.rejects(
				s.report(run.session, 1, pr(50, "Fixed.")),
				/goes into `epic` now.*[Nn]ever change that/s,
			);
			await s.report(run.session, 1, pr(50, "Fixed."));
			await s.run(ref, 1, "pr", ctx);
		}));

	it("gets a whole review by the review's model, which hears what was found before", () =>
		s.coding(async (ref, ctx) => {
			const { commit } = await s.opened(ref, 1, 50, ctx);
			const first = await s.reviewer(ref, 50, ctx);
			await s.reviewed(first.session, 50, commit);
			await s.review(ref, 50, "reviewed", ctx);
			retarget();
			await s.look(ref, ctx);
			const second = await s.reviewer(ref, 50, ctx, first);
			assert.equal(second.model?.model, "claude-opus-5-6");
			assert.match(second.told[0]!.text, /## How to review/);
			assert.match(second.told[0]!.text, /git diff origin\/epic\.\.\./);
			assert.doesNotMatch(second.told[0]!.text, /Nothing was pushed since/);
		}));
});

it("counts the rounds of an issue, whichever pull request its agent opens", () =>
	s.coding(async (ref, ctx) => {
		const { its, run } = await s.opened(ref, 1, 50, ctx, { checks: "FAILURE" });
		for (const number of [51, 52]) {
			await eventually(() => its.told.length === number - 49, `round ${number - 50}`, ctx);
			await s.run(ref, 1, "working", ctx);
			s.change(number - 1, { state: "CLOSED" });
			s.push(run, number, `${number}.txt`, { checks: "FAILURE" });
			await s.report(run.session, 1, pr(number));
		}
		await s.run(ref, 1, "pr", ctx);
		await s.look(ref, ctx);
		await aWhile();
		assert.equal(its.told.length, 3, "its brief and two rounds");
		await s.sendBack(ref, 52, "", ctx);
		await eventually(() => its.told.length === 4, "the person's", ctx);
		await s.run(ref, 1, "working", ctx);
		await s.report(run.session, 1, pr(52));
		await eventually(() => its.told.length === 5, "by itself again", ctx);
	}));

it("leaves a pull request whose checks can't be told to a person, and sends nothing back for it", () =>
	s.coding(async (ref, ctx) => {
		const passed = [{ name: "unit", id: 1, conclusion: "SUCCESS" }];
		const { its } = await s.opened(ref, 1, 50, ctx, { checks: "FAILURE", runs: passed });
		await s.look(ref, ctx);
		await aWhile();
		assert.equal(ref.heads!.value[0]?.unclear, true);
		assert.deepEqual([its.told.length, ref.rounds!.value, ref.reviews!.value], [1, [], []]);
		await s.run(ref, 1, "pr", ctx);
	}));

describe("a review whose board lets go of it", () => {
	it("has its session stopped before its slot is given away, when the board names another repository", () =>
		s.coding(async (ref, ctx) => {
			await s.opened(ref, 1, 50, ctx);
			const reviewer = await s.reviewer(ref, 50, ctx);
			await ref.setRepo!({ repo: "acme/site" }, ctx);
			await until(ref.repo!, (now) => now === "acme/site", within("the other name", ctx));
			await eventually(() => reviewer.stopped, "the reviewer's end", ctx);
		}));

	it("has its session stopped when the board is deleted", async () => {
		let stopped = () => false;
		await s.coding(async (ref, ctx) => {
			await s.opened(ref, 1, 50, ctx);
			const reviewer = await s.reviewer(ref, 50, ctx);
			stopped = () => reviewer.stopped;
		});
		await s.removeBoard();
		await s.k.host.root((ctx) => eventually(stopped, "the reviewer's end", ctx), context);
	});
});
