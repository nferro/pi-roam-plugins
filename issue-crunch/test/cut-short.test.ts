// A removal that is cut short, with a real git: killed in the middle, a server that ends at each step, a machine that drops, a role
// that is taken away. After each the board looks at what is really there and goes on from that, or says what a person can run.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { type Ctx, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { refused, within } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore } from "../coding-store.ts";
import type { Remains, Run } from "../contract.ts";
import { CleanStage, deleting, pressOn } from "./clean-stage.ts";
import { aWhile, type Board, eventually } from "./review-stage.ts";

let s: CleanStage;
beforeEach(async () => {
	s = new CleanStage();
	await s.open();
});
afterEach(() => s.close());

const LEFT = { issue: 1, orphan: "" };

/** Has a run whose pull request is merged, for the next look to see. */
async function merged(ref: Board, ctx: Ctx<PiRoamPrincipal>): Promise<Run> {
	const { run } = await s.reviewedPull(ref, 1, 50, ctx);
	s.fill(run.worktree);
	s.merged(50, 1);
	return run;
}

const has = (kind: string) => (one: Remains) => one.why.some((why) => why.kind === kind);

/** Does what a reason says a person can: every line of it that is a command. */
function asAPerson(remains: Remains, kind: string): void {
	const { detail } = remains.why.find((one) => one.kind === kind)!;
	const commands = detail.split("\n").filter((line) => /^(git|rm|chmod) /.test(line));
	assert.ok(commands.length > 0, detail);
	for (const command of commands) execFileSync("sh", ["-ec", command], { cwd: "/", stdio: "pipe" });
}

/** Fills `folder` with so many files that git takes a while to delete them. */
function heap(folder: string): void {
	mkdirSync(folder, { recursive: true });
	for (let at = 0; at < 30_000; at += 1) writeFileSync(join(folder, `${at}.o`), "");
}

describe("git killed in the middle of a removal", () => {
	/** Ends the server while git removes `run`, once `begun` says that it has begun. */
	async function killed(run: Run, begun: () => boolean): Promise<void> {
		const { promise: sent, resolve } = Promise.withResolvers<void>();
		s.machines.before = async (argv) => {
			if (argv.includes("remove")) resolve();
		};
		await s.asAnn(async (ref, ctx) => {
			await s.look(ref, ctx);
			await sent;
			await eventually(begun, "the first file to go", ctx);
		});
		await s.k.reload();
		s.machines.before = async () => {};
		assert.ok(existsSync(run.worktree), "it was in the middle of it");
	}

	it("leaves a folder that is no worktree any more: it is not touched again, but named with what clears it", async () => {
		let run!: Run;
		await s.coding(async (ref, ctx) => {
			run = await merged(ref, ctx);
		});
		heap(join(run.worktree, ".tmp"));
		// git deletes in the folder's own order: only once its link to the clone is gone is it none.
		await killed(run, () => readdirSync(join(run.worktree, ".tmp")).length < 30_000);
		rmSync(join(run.worktree, ".git"), { force: true });
		await s.asAnn(async (ref, ctx) => {
			const broken = await s.left(ref, 1, has("broken"), ctx);
			assert.deepEqual([broken.stage, broken.mayThrow, broken.mayCheck], ["removing", false, true]);
			assert.ok(broken.why[0]!.detail.startsWith(run.worktree));
			const before = s.all();
			const sent = deleting(s.machines).length;
			for (let look = 0; look < 3; look += 1) await s.look(ref, ctx);
			await ref.checkRemains!(LEFT, ctx);
			await s.left(ref, 1, (one) => has("broken")(one) && one.checkedAt > broken.checkedAt, ctx);
			await refused(ref.lookAtRemains!(LEFT, ctx), "forbidden", "remainsHalf");
			await aWhile();
			assert.deepEqual([deleting(s.machines).length, s.all()], [sent, before]);
			asAPerson(broken, "broken");
			await ref.checkRemains!(LEFT, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(s.on.git(["branch", "--list", run.branch]), "", "and the rest is done");
		});
	});

	it("leaves a worktree that lacks files: it stays, and a person throws the rest away", async () => {
		let run!: Run;
		await s.coding(async (ref, ctx) => {
			run = await merged(ref, ctx);
		});
		heap(join(run.worktree, ".tmp"));
		await killed(run, () => readdirSync(join(run.worktree, ".tmp")).length < 30_000);
		// Whatever git got to on this disk, this is what it may leave.
		rmSync(run.worktree, { recursive: true, force: true });
		s.on.git(["worktree", "prune"]);
		s.on.git(["worktree", "add", "-q", run.worktree, run.branch]);
		rmSync(join(run.worktree, "README.md"));
		await s.k.reload();
		await s.asAnn(async (ref, ctx) => {
			const partly = await s.left(ref, 1, has("partly"), ctx);
			assert.deepEqual(
				partly.why.map(({ kind, names }) => [kind, names]),
				[
					["partly", []],
					["changed", ["README.md"]],
				],
			);
			assert.equal(partly.stage, "idle");
			await ref.throwAway!(pressOn(await ref.lookAtRemains!(LEFT, ctx)), ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(run.worktree), false);
		});
	});
});

describe("a file that appears between the last look and the removal", () => {
	it("makes git itself refuse, also in a clone that is set to hide it, and is there afterwards", () =>
		s.coding(async (ref, ctx) => {
			s.on.git(["config", "status.showUntrackedFiles", "no"]);
			const run = await merged(ref, ctx);
			s.machines.before = async (argv) => {
				if (argv.includes("remove")) writeFileSync(join(run.worktree, "just-now.txt"), "nowhere else\n");
			};
			await s.look(ref, ctx);
			const kept = await s.left(ref, 1, has("git"), ctx);
			assert.deepEqual(
				kept.why.map(({ kind }) => kind),
				["git", "changed"],
			);
			assert.match(kept.why[0]!.detail, /contains modified or untracked files/);
			assert.ok(existsSync(join(run.worktree, "just-now.txt")));
			assert.ok(existsSync(join(run.worktree, ".tmp")), "nothing of it is gone");
			// Nothing was removed, so its agent may go on in it.
			assert.equal(kept.stage, "idle");
		}));
});

describe("a restart", () => {
	/** Commands after which nobody hears of anything: what they did is done. */
	const deaf = (word: string, when: "before" | "after") => {
		const { promise: reached, resolve } = Promise.withResolvers<void>();
		s.machines[when] = async (argv) => {
			if (!argv.includes(word)) return;
			resolve();
			await new Promise(() => {});
		};
		return reached;
	};

	for (const [what, word, when, commands] of [
		["at the first look", "status", "after", 2],
		["just before the removal", "remove", "before", 2],
		["just after the removal", "remove", "after", 2],
		["just before the branch goes", "-D", "before", 2],
		["just after the branch went", "-D", "after", 2],
	] as const) {
		it(`${what} goes on with what is there, and does nothing twice`, async () => {
			let run!: Run;
			await s.coding(async (ref, ctx) => {
				run = await merged(ref, ctx);
				const world = s.world(run);
				const reached = deaf(word, when);
				await s.look(ref, ctx);
				await reached;
				assert.deepEqual(s.world(run), world);
			});
			s.machines.before = async () => {};
			s.machines.after = async () => {};
			const world = s.world(run);
			await s.k.reload();
			await s.asAnn(async (ref, ctx) => {
				await s.left(ref, 1, "gone", ctx);
			});
			assert.deepEqual(s.world(run), world);
			assert.equal(existsSync(run.worktree), false);
			assert.equal(s.on.git(["branch", "--list", run.branch]), "");
			assert.equal(deleting(s.machines).length, commands);
			assert.equal(s.desk.of(run.session).archived, true);
		});
	}

	it("while the sessions are archived archives the rest, and forgets the run", async () => {
		const archive = s.desk.archive.bind(s.desk);
		const { promise: reached, resolve } = Promise.withResolvers<void>();
		await s.coding(async (ref, ctx) => {
			await merged(ref, ctx);
			await eventually(() => s.desk.sessions.some(({ archived }) => archived), "the reviewer's end", ctx);
			s.desk.archive = () => {
				resolve();
				return new Promise(() => {});
			};
			await s.look(ref, ctx);
			await reached;
			await s.left(ref, 1, ({ stage }) => stage === "sessions", ctx);
		});
		s.desk.archive = archive;
		await s.k.reload();
		await s.asAnn(async (ref, ctx) => void (await s.left(ref, 1, "gone", ctx)));
		assert.ok(s.desk.sessions.every(({ archived }) => archived));
	});

	it("with a press that nothing was done for yet carries that out, if all is as it was shown", async () => {
		let run!: Run;
		await s.coding(async (ref, ctx) => {
			await ref.queueIssue!({ issue: 1 }, ctx);
			run = await s.run(ref, 1, "working", ctx);
			await ref.stopRun!({ issue: 1 }, ctx);
			await s.run(ref, 1, ({ stage, halting }) => stage === "stopped" && !halting, ctx);
			writeFileSync(join(run.worktree, "half.txt"), "half\n");
			const loss = await ref.lookAtRemains!(LEFT, ctx);
			const reached = deaf("status", "before");
			await ref.throwAway!(pressOn(loss), ctx);
			await reached;
		});
		s.machines.before = async () => {};
		await s.k.reload();
		await s.asAnn(async (ref, ctx) => void (await s.left(ref, 1, "gone", ctx)));
		assert.equal(existsSync(run.worktree), false);
	});
});

it("a machine that drops while git removes: the board looks again in an hour, or when asked, and does the rest", () =>
	s.coding(async (ref, ctx) => {
		const run = await merged(ref, ctx);
		s.machines.after = async (argv) => {
			if (argv.includes("remove")) throw new Error("the connection dropped");
		};
		await s.look(ref, ctx);
		const stuck = await s.left(ref, 1, has("machine"), ctx);
		assert.deepEqual([stuck.stage, stuck.why[0]?.detail], ["removing", "the connection dropped"]);
		s.machines.after = async () => {};
		await s.look(ref, ctx);
		await aWhile();
		await s.left(ref, 1, has("machine"), ctx);
		s.pass(61 * 60_000);
		await s.look(ref, ctx);
		await s.left(ref, 1, "gone", ctx);
		assert.equal(s.on.git(["branch", "--list", run.branch]), "");
		assert.equal(deleting(s.machines).length, 2);
	}));

/** Has a run that a person stopped, with a commit and an ignored file that are nowhere else, and presses to throw it away. */
async function thrown(ref: Board, ctx: Ctx<PiRoamPrincipal>, press = ref): Promise<{ run: Run; pressed: Pressed }> {
	await ref.queueIssue!({ issue: 1 }, ctx);
	const run = await s.run(ref, 1, "working", ctx);
	await ref.stopRun!({ issue: 1 }, ctx);
	await s.run(ref, 1, ({ stage, halting }) => stage === "stopped" && !halting, ctx);
	s.fill(run.worktree);
	s.on.git(["commit", "-q", "--allow-empty", "-m", "only here"], run.worktree);
	writeFileSync(join(run.worktree, "ledger.csv"), "customers\n");
	const pressed = pressOn(await press.lookAtRemains!(LEFT, ctx));
	return { run, pressed };
}
type Pressed = ReturnType<typeof pressOn>;

it("a role taken away while git removes: another person's look goes on, deletes no branch that was thrown away, and says so", () =>
	s.coding(async (ref, ctx) => {
		const leo = await s.k.person("Leo");
		let run!: Run;
		await s.as(leo, async (his, inner) => {
			const { run: his1, pressed } = await thrown(his, inner);
			run = his1;
			s.machines.after = async (argv) => {
				if (argv.includes("remove")) s.machines.barred.add(leo.person);
			};
			await his.throwAway!(pressed, inner);
			await s.left(his, 1, (one) => one.stage === "removing" && has("queuer")(one), inner);
		});
		await ref.checkRemains!(LEFT, ctx);
		const { why, stage, orphan } = await s.left(ref, 1, has("branchStays"), ctx);
		assert.deepEqual([why.map(({ detail }) => detail), stage], [[run.branch], "told"]);
		await ref.dismissRemains!({ issue: 1, orphan }, ctx);
		await until(ref.remains!, ({ length }) => length === 0, within("its end", ctx));
		assert.deepEqual(ref.runs!.value, []);
		assert.equal(s.on.git(["log", "-1", "--format=%s", run.branch]), "only here");
	}));

describe("a folder that git could not empty", () => {
	it("is named with git's own words and commands that work, and takes no press and no agent until it is cleared", () =>
		s.coding(async (ref, ctx) => {
			const { run, pressed } = await thrown(ref, ctx);
			const closed = join(run.worktree, ".tmp", "gate");
			s.machines.before = async (argv) => {
				if (argv.includes("remove")) chmodSync(closed, 0o555);
			};
			// Whatever order git deletes in on this disk: its link to the clone goes as well.
			s.machines.after = async (argv) => {
				if (argv.includes("remove")) rmSync(join(run.worktree, ".git"), { force: true });
			};
			await ref.throwAway!(pressed, ctx);
			const broken = await s.left(ref, 1, has("broken"), ctx);
			assert.deepEqual(
				[broken.why.map(({ kind }) => kind), broken.stage, broken.mayThrow, broken.mayCheck],
				[["broken", "git"], "removing", false, true],
			);
			assert.match(broken.why[1]!.detail, /Permission denied/);
			assert.doesNotMatch(broken.why[0]!.detail, /worktree remove/, "git lists it no more");
			for (const ask of [
				ref.throwAway!(pressed, ctx),
				ref.lookAtRemains!(LEFT, ctx),
				ref.queueIssue!({ issue: 1 }, ctx),
			]) {
				await refused(ask, "forbidden", "remainsHalf");
			}
			assert.deepEqual((await s.left(ref, 1, () => true, ctx)).why, broken.why, "what to do is not lost");
			asAPerson(broken, "broken");
			await ref.checkRemains!(LEFT, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(s.on.git(["branch", "--list", run.branch]), "", "the press was for the branch too");
		}));

	it("that git still lists is named with the command that ends that too", () =>
		s.coding(async (ref, ctx) => {
			const { run, pressed } = await thrown(ref, ctx);
			s.machines.before = async (argv) => {
				if (!argv.includes("remove")) return;
				rmSync(join(run.worktree, ".git"));
				throw new Error("the connection dropped");
			};
			await ref.throwAway!(pressed, ctx);
			await s.left(ref, 1, has("machine"), ctx);
			s.machines.before = async () => {};
			await ref.checkRemains!(LEFT, ctx);
			const broken = await s.left(ref, 1, has("broken"), ctx);
			assert.match(broken.why[0]!.detail, /worktree remove/);
			asAPerson(broken, "broken");
			await ref.checkRemains!(LEFT, ctx);
			await s.left(ref, 1, "gone", ctx);
		}));
});

describe("a press that was cut after something of it was gone", () => {
	/** Has the server end once `gone` of the worktree is deleted by a removal; answers what `then` finds afterwards. */
	async function cut(
		gone: string,
		then: (ref: Board, run: Run, ctx: Ctx<PiRoamPrincipal>) => Promise<void>,
		late = 0,
	) {
		let run!: Run;
		await s.coding(async (ref, ctx) => {
			const { run: its, pressed } = await thrown(ref, ctx);
			run = its;
			const { promise: reached, resolve } = Promise.withResolvers<void>();
			s.machines.before = async (argv) => {
				if (!argv.includes("remove")) return;
				if (gone !== "") rmSync(join(run.worktree, gone));
				resolve();
				await new Promise(() => {});
			};
			await ref.throwAway!(pressed, ctx);
			await reached;
		});
		s.machines.before = async () => {};
		if (late > 0) s.pass(late);
		await s.k.reload();
		await s.asAnn((ref, ctx) => then(ref, run, ctx));
	}

	for (const late of [0, 11 * 60_000]) {
		it(`never says that nothing was removed${late > 0 ? ", nor when it was too late as well" : ""}`, () =>
			cut(
				"ledger.csv",
				async (ref, run, ctx) => {
					const { why, stage } = await s.left(
						ref,
						1,
						(one) => one.stage === "idle" && one.why[0]?.kind !== "unmerged",
						ctx,
					);
					assert.deepEqual([why.map(({ kind }) => kind), stage], [["partly"], "idle"]);
					assert.ok(existsSync(join(run.worktree, "README.md")));
				},
				late,
			));
	}

	it("that comes too late with everything still there says that nothing was removed", () =>
		cut(
			"",
			async (ref, _run, ctx) => {
				await s.left(ref, 1, has("late"), ctx);
			},
			11 * 60_000,
		));

	it("lets no agent go on where files that were committed are missing, however often it is checked", () =>
		cut("README.md", async (ref, run, ctx) => {
			await s.left(ref, 1, has("partly"), ctx);
			const store = await s.k.host.get(CodingStore, {}, ctx);
			for (let round = 0; round < 2; round += 1) {
				await refused(ref.queueIssue!({ issue: 1 }, ctx), "forbidden", "remainsPartly");
				const report = { outcome: "pr", pull: 50, checked: "x", toCheck: "x" } as const;
				const by = s.ann.person;
				const back = { kind: "return", by, base: "main", answer: "Fix it.", place: 0, report } as const;
				assert.equal(await store.step({ board: s.board, issue: 1, event: back }, ctx), false);
				await ref.checkRemains!(LEFT, ctx);
				await s.left(ref, 1, (one) => one.stage === "idle" && has("partly")(one) && has("changed")(one), ctx);
			}
			await ref.throwAway!(pressOn(await ref.lookAtRemains!(LEFT, ctx)), ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(run.worktree), false);
		}));
});

it("a branch that git can't delete is tried again, and said", () =>
	s.coding(async (ref, ctx) => {
		const run = await merged(ref, ctx);
		const lock = join(s.on.repository, ".git", "packed-refs.lock");
		s.machines.after = async (argv) => {
			if (argv.includes("remove")) writeFileSync(lock, "");
		};
		await s.look(ref, ctx);
		const stuck = await s.left(ref, 1, has("branch"), ctx);
		assert.equal(stuck.stage, "branch");
		assert.match(stuck.why[0]!.detail, /packed-refs/);
		assert.ok(s.on.git(["rev-parse", "--verify", run.branch]));
		rmSync(lock);
		s.machines.after = async () => {};
		await ref.checkRemains!(LEFT, ctx);
		await s.left(ref, 1, "gone", ctx);
		assert.equal(s.on.git(["branch", "--list", run.branch]), "");
	}));
