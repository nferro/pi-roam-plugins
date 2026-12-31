// Throwing away what a run left, on the server and with a real git: the look shows all that would be lost and changes nothing,
// the press counts for just that and for whoever still may, and afterwards the issue starts afresh.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { type Ctx, type PiRoamPrincipal, type SessionId, until } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { refused, within } from "@earendil-works/pi-roam/v1/testing";
import type { Loss, Run } from "../contract.ts";
import { CleanStage, deleting, pressOn } from "./clean-stage.ts";
import { aWhile, type Board, eventually } from "./review-stage.ts";

let s: CleanStage;
beforeEach(async () => {
	s = new CleanStage();
	await s.open();
});
afterEach(() => s.close());

const MAC = "mac" as MachineId;
const LONG_AGO = 1_600_000_000;
const LEFT = { issue: 1, orphan: "" };
const kinds = (why: Loss["lost"]) => why.map(({ kind, count }) => [kind, count]);

/** Has an agent at work on `issue`, and a person stop it. */
async function stopped(ref: Board, issue: number, ctx: Ctx<PiRoamPrincipal>): Promise<Run> {
	await ref.queueIssue!({ issue }, ctx);
	const run = await s.run(ref, issue, "working", ctx);
	await ref.stopRun!({ issue }, ctx);
	await s.run(ref, issue, ({ stage, halting }) => stage === "stopped" && !halting, ctx);
	return run;
}

/** Leaves work of every kind in the worktree of `run`: 25 new files, a change, a commit, and an ignored file nobody knows. */
function work({ worktree }: Run): void {
	s.on.git(["commit", "-q", "--allow-empty", "-m", "half of it"], worktree);
	s.fill(worktree);
	appendFileSync(join(worktree, "README.md"), "more\n");
	mkdirSync(join(worktree, "new"));
	for (let at = 10; at < 35; at += 1) writeFileSync(join(worktree, "new", `${at}.txt`), "x");
	writeFileSync(join(worktree, "ledger.csv"), "customers\n");
	mkdirSync(join(worktree, "secret"));
	writeFileSync(join(worktree, "secret", "key"), "x");
	// One version staged, and another on the disk.
	writeFileSync(join(worktree, "app", "both.txt"), "staged 1\n");
	s.on.git(["add", "app/both.txt"], worktree);
	writeFileSync(join(worktree, "app", "both.txt"), "on disk!\n");
	utimesSync(join(worktree, "app", "both.txt"), LONG_AGO, LONG_AGO);
}

const why = (ref: Board, ctx: Ctx<PiRoamPrincipal>, kind: string) =>
	s.left(ref, 1, ({ why: all, stage }) => stage === "idle" && all.some((one) => one.kind === kind), ctx);

describe("the look before", () => {
	it("shows the path, and each kind of loss with its first twenty names and its count, and changes nothing", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			work(run);
			const before = s.all();
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			assert.deepEqual([loss.worktree, loss.branch, loss.bars], [run.worktree, run.branch, []]);
			assert.equal(loss.commit, s.on.git(["rev-parse", "HEAD"], run.worktree));
			assert.deepEqual(kinds(loss.lost), [
				["commits", 1],
				["changed", 27],
				["ignored", 2],
			]);
			const [commits, changed, ignored] = loss.lost;
			assert.match(commits!.names[0]!, /^[0-9a-f]+ half of it$/);
			assert.deepEqual([changed!.names.length, changed!.names.slice(0, 2)], [20, ["README.md", "app/both.txt"]]);
			assert.deepEqual(ignored!.names, ["ledger.csv", "secret/key"], "a folder by the files in it");
			await aWhile();
			assert.deepEqual(s.all(), before);
			assert.deepEqual(deleting(s.machines), []);
			const again = await ref.lookAtRemains!(LEFT, ctx);
			assert.deepEqual({ ...again, print: "", at: 0 }, { ...loss, print: "", at: 0 }, "the same again");
			assert.notEqual(again.print, loss.print, "but another look");
		}));

	it("says when nothing would be lost, and counts a commit as lost once its branch is gone from GitHub", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.change(50, { state: "CLOSED" });
			await s.look(ref, ctx);
			await why(ref, ctx, "closed");
			assert.deepEqual((await ref.lookAtRemains!(LEFT, ctx)).lost, []);
			s.on.git(["push", "-q", "origin", `:${run.branch}`], join(s.on.folder, "author"));
			assert.deepEqual(kinds((await ref.lookAtRemains!(LEFT, ctx)).lost), [["commits", 1]]);
			s.on.git(["remote", "set-url", "origin", join(s.on.folder, "nowhere.git")]);
			const { bars, print } = await ref.lookAtRemains!(LEFT, ctx);
			assert.deepEqual([bars[0]?.kind, print], ["unsure", ""], "nobody can tell without GitHub");
		}));

	it("names what keeps it from anyone, and no press gets past that", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			const free = await ref.lookAtRemains!(LEFT, ctx);
			const inner = join(run.worktree, ".tmp", "inner");
			const cases: readonly (readonly [string, () => void, () => void])[] = [
				[
					"inner",
					() => s.on.git(["worktree", "add", "-q", "-b", "inner", inner]),
					() => s.on.git(["worktree", "remove", inner]),
				],
				[
					"locked",
					() => s.on.git(["worktree", "lock", run.worktree]),
					() => s.on.git(["worktree", "unlock", run.worktree]),
				],
				[
					"taken",
					() => s.on.git(["checkout", "-q", "-b", "mine"], run.worktree),
					() => s.on.git(["checkout", "-q", run.branch], run.worktree),
				],
			];
			for (const [kind, arrange, undo] of cases) {
				arrange();
				const before = s.all();
				const { bars, print, commit } = await ref.lookAtRemains!(LEFT, ctx);
				assert.deepEqual([bars.map((one) => one.kind), print], [[kind], ""]);
				for (const press of [free, { ...free, print, commit }]) {
					await ref.throwAway!(pressOn(press), ctx);
					await why(ref, ctx, kind);
					await ref.checkRemains!(LEFT, ctx);
					await why(ref, ctx, "unmerged");
				}
				assert.deepEqual(s.all(), before, kind);
				undo();
			}
			assert.deepEqual(deleting(s.machines), []);
		}));
});

describe("the press", () => {
	it("removes the worktree, the branch and the run, and the issue starts afresh", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			work(run);
			const world = s.world(run);
			await ref.throwAway!(pressOn(await ref.lookAtRemains!(LEFT, ctx)), ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(run.worktree), false);
			assert.deepEqual(s.world(run), world, "nothing else is touched, nor what the links lead to");
			assert.deepEqual(deleting(s.machines), [
				["worktree", "remove", "--force", run.worktree],
				["branch", "-D", run.branch],
			]);
			assert.equal(s.desk.of(run.session).archived, true);
			await ref.queueIssue!({ issue: 1 }, ctx);
			const again = await s.run(ref, 1, "working", ctx);
			assert.deepEqual([again.branch, again.worktree], [run.branch, run.worktree]);
			assert.equal(existsSync(join(again.worktree, "new")), false);
			assert.doesNotMatch(s.desk.of(again.session).told[0]!.text, /Another session worked/);
		}));

	it("needs no force when nothing is uncommitted, so git looks once more itself", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			s.on.git(["commit", "-q", "--allow-empty", "-m", "half of it"], run.worktree);
			await ref.throwAway!(pressOn(await ref.lookAtRemains!(LEFT, ctx)), ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.deepEqual(deleting(s.machines)[0], ["worktree", "remove", run.worktree]);
		}));

	it("starts on the next free branch when the old one is on GitHub", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.change(50, { state: "CLOSED" });
			await s.look(ref, ctx);
			await why(ref, ctx, "closed");
			await ref.throwAway!(pressOn(await ref.lookAtRemains!(LEFT, ctx)), ctx);
			await s.left(ref, 1, "gone", ctx);
			await ref.queueIssue!({ issue: 1 }, ctx);
			assert.equal((await s.run(ref, 1, "working", ctx)).branch, `${run.branch}-2`);
			assert.ok(s.on.git(["ls-remote", "--heads", "origin", run.branch]), "that one stays");
		}));

	const LATER: Readonly<Record<string, (run: Run) => void>> = {
		"a file more": ({ worktree }) => writeFileSync(join(worktree, "just-now.txt"), "x"),
		"another ignored file": ({ worktree }) => writeFileSync(join(worktree, "app", "ledger.csv"), "x"),
		"a file more in an ignored folder that was shown": ({ worktree }) =>
			writeFileSync(join(worktree, "secret", "new-ledger.csv"), "nowhere else\n"),
		"more in a file that was shown": ({ worktree }) => appendFileSync(join(worktree, "new", "10.txt"), "500 lines\n"),
		"more in a changed file that was shown": ({ worktree }) => appendFileSync(join(worktree, "README.md"), "more\n"),
		"more in an ignored file that was shown": ({ worktree }) => appendFileSync(join(worktree, "ledger.csv"), "Bob\n"),
		"something else of the same length in a file that was shown": ({ worktree }) =>
			writeFileSync(join(worktree, "ledger.csv"), "Customers\n"),
		"a file less": ({ worktree }) => rmSync(join(worktree, "new", "10.txt")),
		"a file that is only past the first twenty": ({ worktree }) => writeFileSync(join(worktree, "zz.txt"), "x"),
		"a commit more": ({ worktree }) => s.on.git(["commit", "-q", "--allow-empty", "-m", "more"], worktree),
		"a changed file that is staged now": ({ worktree }) => s.on.git(["add", "README.md"], worktree),
		"another staged version of a file that is on the disk as before": ({ worktree }) => {
			writeFileSync(join(worktree, "app", "both.txt"), "staged 2\n");
			s.on.git(["add", "app/both.txt"], worktree);
			writeFileSync(join(worktree, "app", "both.txt"), "on disk!\n");
			utimesSync(join(worktree, "app", "both.txt"), LONG_AGO, LONG_AGO);
		},
		"a file whose changes are hidden now": ({ worktree }) =>
			s.on.git(["update-index", "--assume-unchanged", ".gitignore"], worktree),
	};
	for (const [what, change] of Object.entries(LATER)) {
		it(`removes nothing when there is ${what} since the look`, () =>
			s.coding(async (ref, ctx) => {
				const run = await stopped(ref, 1, ctx);
				work(run);
				const loss = await ref.lookAtRemains!(LEFT, ctx);
				change(run);
				const before = s.all();
				await ref.throwAway!(pressOn(loss), ctx);
				await why(ref, ctx, "different");
				assert.deepEqual([deleting(s.machines), s.all()], [[], before]);
				// Looked at again, it goes.
				await ref.throwAway!(pressOn(await ref.lookAtRemains!(LEFT, ctx)), ctx);
				await s.left(ref, 1, "gone", ctx);
			}));
	}

	it("removes nothing on a look from before another agent worked there, though it finds all as it was", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			await stopped(ref, 1, ctx);
			await ref.throwAway!(pressOn(loss), ctx);
			await why(ref, ctx, "different");
			assert.deepEqual([deleting(s.machines), existsSync(run.worktree)], [[], true]);
		}));

	it("takes no look that is older than ten minutes, whatever time it claims, and says so", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			s.pass(9 * 60_000);
			const fresh = await ref.lookAtRemains!(LEFT, ctx);
			s.pass(2 * 60_000);
			assert.equal(await ref.throwAway!(pressOn(loss), ctx), "old");
			assert.equal(await ref.throwAway!({ ...pressOn(loss), at: (Date.now() + 60_000) as never }, ctx), "old");
			await aWhile();
			assert.equal((await s.left(ref, 1, () => true, ctx)).stage, "idle");
			assert.equal(await ref.throwAway!({ ...pressOn(loss), at: fresh.at }, ctx), "taken");
			await why(ref, ctx, "different");
			assert.deepEqual([deleting(s.machines), existsSync(run.worktree)], [[], true]);
			assert.equal(await ref.throwAway!(pressOn(fresh), ctx), "taken");
			await s.left(ref, 1, "gone", ctx);
		}));

	it("removes nothing when a file appears between the server's own two looks", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			work(run);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			s.machines.after = async (argv) => {
				if (!argv.includes("status")) return;
				s.machines.after = async () => {};
				writeFileSync(join(run.worktree, "just-now.txt"), "x");
			};
			await ref.throwAway!(pressOn(loss), ctx);
			await why(ref, ctx, "different");
			assert.deepEqual([deleting(s.machines), existsSync(join(run.worktree, "just-now.txt"))], [[], true]);
		}));

	it("counts once, and nothing starts in the worktree from then on", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			const { promise: removing, resolve } = Promise.withResolvers<void>();
			const { promise: goes, resolve: go } = Promise.withResolvers<void>();
			s.machines.before = async (argv) => {
				if (!argv.includes("remove")) return;
				resolve();
				await goes;
			};
			await ref.throwAway!(pressOn(loss), ctx);
			await removing;
			await s.left(ref, 1, ({ stage, mayThrow }) => stage === "removing" && !mayThrow, ctx);
			await refused(ref.queueIssue!({ issue: 1 }, ctx), "forbidden", "remainsGoing");
			await refused(ref.throwAway!(pressOn(loss), ctx), "forbidden", "remainsBusy");
			await refused(ref.lookAtRemains!(LEFT, ctx), "forbidden", "remainsBusy");
			await refused(ref.checkRemains!(LEFT, ctx), "forbidden", "remainsBusy");
			go();
			await s.left(ref, 1, "gone", ctx);
			assert.equal(deleting(s.machines).length, 2);
			assert.equal(existsSync(run.worktree), false);
		}));

	it("is refused while its agent works, though the board thinks that it rests", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			s.desk.of(run.session).standing = "busy";
			await ref.throwAway!(pressOn(loss), ctx);
			await why(ref, ctx, "busy");
			assert.deepEqual([deleting(s.machines), existsSync(run.worktree)], [[], true]);
		}));

	it("is refused for a run that is queued, at work or waiting, or whose pull request is open", () =>
		s.coding(async (ref, ctx) => {
			const press = { ...LEFT, commit: "", print: "", at: Date.now() as never };
			await refused(ref.throwAway!(press, ctx), "forbidden", "remainsNone");
			await ref.queueIssue!({ issue: 1 }, ctx);
			await s.run(ref, 1, "working", ctx);
			for (const ask of [ref.throwAway!(press, ctx), ref.lookAtRemains!(LEFT, ctx), ref.checkRemains!(LEFT, ctx)]) {
				await refused(ask, "forbidden", "remainsNone");
			}
			await s.reviewedPull(ref, 2, 51, ctx);
			for (const ask of [
				ref.throwAway!({ ...press, issue: 2 }, ctx),
				ref.lookAtRemains!({ ...LEFT, issue: 2 }, ctx),
				ref.checkRemains!({ ...LEFT, issue: 2 }, ctx),
			]) {
				await refused(ask, "forbidden", "remainsBusy");
			}
			assert.deepEqual(ref.remains!.value, []);
		}));

	it("is not carried out when it waited too long, as after an outage", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			const { promise: away, resolve } = Promise.withResolvers<null>();
			const projectOf = s.desk.projectOf.bind(s.desk);
			let asked = 0;
			s.desk.projectOf = async () => (++asked === 1 ? projectOf() : away);
			await ref.throwAway!(pressOn(loss), ctx);
			await eventually(() => asked > 1, "the loop", ctx);
			s.pass(11 * 60_000);
			s.desk.projectOf = projectOf;
			resolve((await projectOf()) as never);
			await why(ref, ctx, "late");
			assert.deepEqual([deleting(s.machines), existsSync(run.worktree)], [[], true]);
		}));

	it("goes for a folder that is gone already, with the branch and its commits shown", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			s.on.git(["commit", "-q", "--allow-empty", "-m", "half of it"], run.worktree);
			s.on.git(["worktree", "remove", run.worktree]);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			assert.deepEqual(kinds(loss.lost), [
				["commits", 1],
				["gone", 0],
			]);
			await ref.throwAway!(pressOn(loss), ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.deepEqual(deleting(s.machines), [["branch", "-D", run.branch]]);
		}));

	it("leaves a branch that is in use elsewhere", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			s.on.git(["worktree", "add", "-q", "--force", join(s.on.folder, "too"), run.branch]);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			assert.deepEqual([kinds(loss.lost), loss.commit], [[["branchUsed", 1]], ""]);
			await ref.throwAway!(pressOn(loss), ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.deepEqual(deleting(s.machines), [["worktree", "remove", run.worktree]]);
			assert.ok(s.on.git(["rev-parse", "--verify", run.branch]));
			assert.ok(existsSync(join(s.on.folder, "too", "README.md")));
		}));

	it("leaves a branch that moved on since its worktree went", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			s.machines.after = async (argv) => {
				if (!argv.includes("remove")) return;
				s.on.git(["commit", "-q", "--allow-empty", "-m", "a person's"]);
				s.on.git(["branch", "-f", run.branch, "HEAD"]);
			};
			await ref.throwAway!(pressOn(loss), ctx);
			const stays = await s.left(ref, 1, ({ stage }) => stage === "told", ctx);
			assert.deepEqual(
				[stays.why.map(({ kind, detail }) => [kind, detail]), stays.mayCheck, stays.mayThrow],
				[[["branchStays", run.branch]], false, false],
			);
			assert.deepEqual([ref.runs!.value, existsSync(run.worktree)], [[], false], "its run is forgotten");
			assert.equal(s.desk.of(run.session).archived, true);
			// The issue starts afresh, in the same folder and beside that branch, and the word stays.
			s.machines.after = async () => {};
			await ref.queueIssue!({ issue: 1 }, ctx);
			const again = await s.run(ref, 1, "working", ctx);
			assert.deepEqual([again.branch, again.worktree], [`${run.branch}-2`, run.worktree]);
			assert.equal(s.on.git(["log", "-1", "--format=%s", run.branch]), "a person's");
			assert.equal(ref.remains!.value.length, 1);
			// No press and no look is for it any more, and it takes the new run along nowhere.
			const { orphan } = stays;
			await refused(ref.checkRemains!({ issue: 1, orphan }, ctx), "forbidden", "remainsBusy");
			await refused(ref.dismissRemains!(LEFT, ctx), "forbidden", "remainsNone");
			s.pass(23 * 60 * 60_000);
			await s.look(ref, ctx);
			await aWhile();
			assert.equal(ref.remains!.value.length, 1);
			const ran = s.machines.ran.length;
			s.pass(2 * 60 * 60_000);
			await s.look(ref, ctx);
			await until(ref.remains!, ({ length }) => length === 0, within("the end of the day", ctx));
			assert.equal(s.machines.ran.length, ran, "no machine is asked for that");
			assert.equal((await s.run(ref, 1, "working", ctx)).session, again.session);
		}));

	it("throws away what is left of a repository the board no longer follows, on whoever presses", async () => {
		const leo = await s.k.person("Leo");
		await s.coding(async (ref, ctx) => {
			await s.as(leo, async (his, inner) => void (await stopped(his, 1, inner)));
			const { worktree } = await s.run(ref, 1, "stopped", ctx);
			await ref.setRepo!({ repo: "acme/site" }, ctx);
			const { orphan } = await s.left(ref, 1, (one) => one.orphan !== "", ctx);
			// The same number of the other repository is another issue.
			await until(ref.snapshot!, (now) => now?.repo === "acme/site", within("the look", ctx));
			s.machines.barred.add(leo.person);
			await refused(ref.lookAtRemains!(LEFT, ctx), "forbidden", "remainsNone");
			const loss = await ref.lookAtRemains!({ issue: 1, orphan }, ctx);
			await ref.throwAway!(pressOn(loss, 1, orphan), ctx);
			await until(ref.remains!, ({ length }) => length === 0, within("its end", ctx));
			assert.equal(existsSync(worktree), false);
		});
	});
});

describe("a run whose machine the project no longer has", () => {
	it("is forgotten by a person who read that all of it stays, and no machine is asked anything", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			work(run);
			await refused(ref.forgetRun!(LEFT, ctx), "forbidden", "machineThere");
			s.machines.gone.add(MAC);
			const [before, ran] = [s.all(), s.machines.ran.length];
			const { bars, print } = await ref.lookAtRemains!(LEFT, ctx);
			assert.deepEqual([bars.map(({ kind }) => kind), print], [["noMachine"], ""]);
			await ref.checkRemains!(LEFT, ctx);
			await why(ref, ctx, "noMachine");
			await ref.forgetRun!(LEFT, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.deepEqual([s.machines.ran.length, s.all()], [ran, before]);
			assert.equal(s.desk.of(run.session).archived, false);
			await refused(ref.forgetRun!(LEFT, ctx), "forbidden", "remainsNone");
			// The issue is free again, on a machine that is there.
			await ref.setWorkplace!({ ...ref.workplace!.value!, machine: "other" as MachineId }, ctx);
			await ref.queueIssue!({ issue: 1 }, ctx);
			await s.run(ref, 1, ({ stage }) => stage === "failed" || stage === "working", ctx);
		}));

	it("is forgotten also when that went in the middle of a removal", () =>
		s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			s.machines.after = async (argv) => {
				if (!argv.includes("remove")) return;
				s.machines.gone.add(MAC);
				throw new Error("no such machine");
			};
			await ref.throwAway!(pressOn(await ref.lookAtRemains!(LEFT, ctx)), ctx);
			await s.left(ref, 1, ({ stage, why: all }) => stage === "removing" && all.length > 0, ctx);
			await ref.checkRemains!(LEFT, ctx);
			await s.left(ref, 1, ({ why: all }) => all[0]?.kind === "noMachine", ctx);
			await ref.forgetRun!(LEFT, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.ok(s.on.git(["rev-parse", run.branch]), "its branch stays");
		}));
});

describe("who may", () => {
	it("no agent, whatever its role, and no person below Editor", async () => {
		const agents = { kind: "worker", session: "setup" as SessionId } as const;
		await s.k.role(s.k.pi, s.board, { kind: "agent", session: agents.session }, "admin");
		const leo = await s.k.person("Leo");
		await s.k.role(s.k.pi, s.board, { kind: "person", person: leo.person }, "participant");
		for (const [who, may] of [
			[agents, false],
			[leo, false],
			[s.ann, true],
		] as const) {
			const granted = await s.k.granted(who, s.k.pi, s.board);
			assert.equal(granted.includes("remains"), true);
			for (const method of ["checkRemains", "lookAtRemains", "throwAway", "forgetRun", "dismissRemains"]) {
				assert.equal(granted.includes(method), may, `${method} for ${JSON.stringify(who)}`);
			}
		}
	});

	it("only those who may use the machine, at the press and again right before the removal", async () => {
		const leo = await s.k.person("Leo");
		await s.coding(async (ref, ctx) => {
			const run = await stopped(ref, 1, ctx);
			work(run);
			await s.as(leo, async (his, inner) => {
				await s.left(his, 1, () => true, inner);
				const loss = await his.lookAtRemains!(LEFT, inner);
				s.machines.barred.add(leo.person);
				for (const ask of [
					his.lookAtRemains!(LEFT, inner),
					his.checkRemains!(LEFT, inner),
					his.throwAway!(pressOn(loss), inner),
				]) {
					await refused(ask, "forbidden", "codeNeedsMachine");
				}
				s.machines.barred.clear();
				// Taken away after the last look, before the command that deletes.
				let looks = 0;
				s.machines.after = async (argv) => {
					if (argv.includes("status") && ++looks === 2) s.machines.barred.add(leo.person);
				};
				const before = s.all();
				await his.throwAway!(pressOn(loss), inner);
				await why(his, inner, "queuer");
				assert.deepEqual([looks, deleting(s.machines), s.all()], [2, [], before]);
			});
			// Another person's look is no press of theirs: the work stays until they press themselves.
			s.machines.after = async () => {};
			await ref.checkRemains!(LEFT, ctx);
			await why(ref, ctx, "changed");
			assert.equal(readFileSync(join(run.worktree, "ledger.csv"), "utf8"), "customers\n");
		});
	});
});
