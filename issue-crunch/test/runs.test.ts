// The rules of a run: what each event makes of each stage, what a session's state leads to, the names it works under, and
// what a report and its pull request must have.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { baseOf, branchOf, isPlainBranch, otherNames, worktreeOf, worktreesLack } from "../branches.ts";
import type { CodeReport, Snapshot } from "../contract.ts";
import { codingModel } from "../models.ts";
import { outcomeLacks } from "../outcomes.ts";
import { pullProblems } from "../pull-check.ts";
import { nextRunStep } from "../run-steps.ts";
import { advance, holdsAnswer, RUN_STAGES, type RunEvent, type RunState, type Stage } from "../runs.ts";
import { offering } from "./fake-desk.ts";

const NOW = 1_000 as EpochMs;
const NEVER = 0 as EpochMs;
const ann = ids.person("ann");
const bob = ids.person("bob");
const S1 = "s1" as SessionId;
const PLAN = {
	epic: 0,
	base: "main",
	branch: "crunch/1-a",
	machine: "mac" as MachineId,
	repository: "/app",
	worktree: "/wt/1",
};
const PR: CodeReport = { outcome: "pr", pull: 9, checked: "all", toCheck: "Nothing" };
const ASKS: CodeReport = { outcome: "decision", question: "Which?", options: ["A", "B"], pick: "A" };

const at = (stage: Stage, more: Partial<RunState> = {}): RunState => ({
	stage,
	since: NEVER,
	place: 1,
	by: ann,
	turn: "t1",
	resume: false,
	answer: "",
	halt: false,
	quiet: true,
	...PLAN,
	tree: "ready",
	worked: true,
	session: S1,
	remindedAt: NEVER,
	retriedAt: NEVER,
	report: null,
	trouble: null,
	...more,
});
const after = (run: RunState | undefined, ...events: RunEvent[]): RunState => {
	let now = run;
	for (const event of events) {
		const next = advance(now, event, NOW);
		assert.ok(next !== undefined && next !== "gone", event.kind);
		now = next;
	}
	return now!;
};

describe("a run", () => {
	const trouble = { step: "agent", detail: "" } as const;
	const begin: RunEvent = { kind: "begin", turn: "t2", plan: PLAN };
	const EVENTS: readonly RunEvent[] = [
		{ kind: "queue", by: bob, place: 2 },
		{ kind: "answer", by: bob, answer: "A", place: 0 },
		{ kind: "return", by: bob, base: "main", report: PR, answer: "Fix it.", place: 0 },
		{ kind: "move", place: 0 },
		{ kind: "leave" },
		begin,
		{ kind: "tree", turn: "t1", tree: "made" },
		{ kind: "told", turn: "t1" },
		{ kind: "unprepared", turn: "t1", trouble },
		{ kind: "report", session: S1, report: PR },
		{ kind: "report", session: S1, report: ASKS },
		{ kind: "report", session: S1, report: { outcome: "done", evidence: "There." } },
		{ kind: "reminded" },
		{ kind: "retried" },
		{ kind: "failed", trouble },
		{ kind: "stalled" },
		{ kind: "woke" },
		{ kind: "stop" },
		{ kind: "closed" },
		{ kind: "closed", atRest: true },
	];

	it("goes from stage to stage by its events, and ignores every other", () => {
		const table = Object.fromEntries(
			RUN_STAGES.map((stage) => [
				stage,
				EVENTS.map((event) => {
					const next = advance(at(stage), event, NOW);
					return next === undefined ? "-" : next === "gone" ? "gone" : next.stage;
				}).join(" "),
			]),
		);
		// queue answer return move leave begin tree told unprepared pr asks done reminded retried failed stalled woke stop closed rested
		assert.deepEqual(table, {
			queued: "- - - queued stopped preparing - - - - - - - - - - - stopped stopped stopped",
			preparing: "- - - - - - preparing working failed pr waiting stopped - - - - - stopped - stopped",
			working: "- - - - - - - - - pr waiting stopped working working failed stalled - stopped - stopped",
			waiting: "- queued - - - - - - - pr waiting stopped - - - - working stopped stopped stopped",
			pr: "queued - queued - - - - - - pr waiting stopped - - - - - - stopped stopped",
			failed: "queued - queued - - - - - - pr waiting stopped - - - - working stopped stopped stopped",
			stalled: "queued - queued - - - - - - pr waiting stopped - - - - working stopped stopped stopped",
			stopped: "queued - queued - - - - - - - - - - - - - - - - -",
		});
	});

	it("starts from nothing by being queued alone, and leaves nothing when it goes before it had anything", () => {
		for (const event of EVENTS) if (event.kind !== "queue") assert.equal(advance(undefined, event, NOW), undefined);
		const queued = after(undefined, { kind: "queue", by: ann, place: 3 });
		assert.deepEqual([queued.stage, queued.place, queued.halt, queued.tree], ["queued", 3, false, "none"]);
		assert.equal(advance(queued, { kind: "leave" }, NOW), "gone");
	});

	it("ignores what an older start still does", () => {
		const old: RunEvent[] = [
			{ kind: "tree", turn: "t0", tree: "ready" },
			{ kind: "opened", turn: "t0", session: S1 },
			{ kind: "told", turn: "t0" },
			{ kind: "lost", turn: "t0" },
			{ kind: "unprepared", turn: "t0", trouble },
		];
		for (const event of old)
			assert.equal(advance(at("preparing", { session: "" as SessionId }), event, NOW), undefined);
	});

	it("takes one session per start, and is told only in one", () => {
		const fresh = at("preparing", { session: "" as SessionId });
		assert.equal(advance(fresh, { kind: "told", turn: "t1" }, NOW), undefined);
		const opened = after(fresh, { kind: "opened", turn: "t1", session: S1 });
		assert.equal(advance(opened, { kind: "opened", turn: "t1", session: "s2" as SessionId }, NOW), undefined);
	});

	it("starts no other session before the old one was stopped, and keeps its worktree", () => {
		const queued = after(at("stalled"), { kind: "queue", by: bob, place: 2 });
		assert.deepEqual([queued.halt, queued.by], [true, bob]);
		assert.equal(advance(queued, begin, NOW), undefined);
		const begun = after(
			queued,
			{ kind: "halted" },
			{ ...begin, plan: { ...PLAN, base: "epic", branch: "x", worktree: "/new/1" } },
		);
		assert.deepEqual(
			[begun.session, begun.branch, begun.worktree, begun.base, begun.tree],
			["", "crunch/1-a", "/wt/1", "epic", "ready"],
		);
	});

	it("goes on where its worktree is, on another machine or in another clone than new ones too", () => {
		for (const plan of [
			{ ...PLAN, machine: "other" as MachineId },
			{ ...PLAN, repository: "/other" },
		]) {
			const begun = after(at("queued"), { kind: "begin", turn: "t2", plan });
			assert.deepEqual([begun.tree, begun.machine, begun.repository], ["ready", PLAN.machine, PLAN.repository]);
			const fresh = after(at("queued", { tree: "none" }), { kind: "begin", turn: "t2", plan });
			assert.deepEqual([fresh.machine, fresh.repository], [plan.machine, plan.repository]);
		}
	});

	it("is forgotten when its issue closes only if it has nothing on a machine", () => {
		for (const stage of ["queued", "waiting", "pr", "failed", "stalled", "stopped"] as const) {
			assert.equal(advance(at(stage, { tree: "none" }), { kind: "closed" }, NOW), "gone", stage);
			for (const tree of ["claimed", "made", "ready"] as const) {
				const over = advance(at(stage, { tree, report: PR, answer: "x", resume: true }), { kind: "closed" }, NOW);
				if (stage === "stopped") assert.equal(over, undefined);
				else assert.deepEqual({ ...PLAN, ...(over as RunState), since: 0 }, { ...(over as RunState), since: 0 });
			}
		}
		const closed = after(at("pr", { report: PR }), { kind: "closed" });
		assert.deepEqual([closed.stage, closed.report, closed.session, closed.worktree], ["stopped", PR, S1, "/wt/1"]);
		assert.equal(after(at("waiting", { report: ASKS }), { kind: "closed" }).report, null);
	});

	it("takes the branch it is claimed on, when its own was taken", () => {
		const claimed = after(at("preparing"), { kind: "tree", turn: "t1", tree: "claimed", branch: "crunch/1-a-2" });
		assert.equal(claimed.branch, "crunch/1-a-2");
		assert.equal(after(claimed, { kind: "tree", turn: "t1", tree: "made" }).branch, "crunch/1-a-2");
	});

	it("goes on with an answer in its session, or hands it with the question to the next one", () => {
		const answered = after(at("waiting", { report: ASKS }), { kind: "answer", by: bob, answer: "A", place: 0 });
		assert.deepEqual([answered.resume, answered.by, answered.halt], [true, bob, false]);
		const begun = after(answered, begin);
		assert.deepEqual([begun.session, begun.report], [S1, ASKS]);
		const lost = after(begun, { kind: "lost", turn: "t2" });
		assert.deepEqual([lost.session, lost.answer, lost.report], ["", "A", ASKS]);
		const told = after(begun, { kind: "told", turn: "t2" });
		assert.deepEqual([told.answer, told.report, told.resume], ["", null, false]);
		// Not delivered: the same session gets it at the next try, however often, and once it is gone the next one does.
		const again = [
			{ kind: "unprepared", turn: "t2", trouble },
			{ kind: "queue", by: ann, place: 4 },
		] as const;
		const failed = after(begun, ...again);
		for (const run of [failed, after(failed, begin, ...again)]) {
			assert.deepEqual([run.stage, run.resume, run.answer, run.halt], ["queued", true, "A", false]);
			assert.deepEqual([run.session, run.report], [S1, ASKS]);
		}
		const next = after(lost, { kind: "opened", turn: "t2", session: "s2" as SessionId }, ...again);
		assert.deepEqual([next.resume, next.answer, next.report, next.halt], [false, "A", ASKS, true]);
		// Someone talked to the session instead, or it reported all the same: the answer is not sent any more.
		const undelivered = after(begun, again[0]);
		assert.deepEqual(
			[after(undelivered, { kind: "woke" }).answer, after(undelivered, { kind: "woke" }).resume],
			["", false],
		);
		const reported = after(undelivered, { kind: "report", session: S1, report: PR }, again[1]);
		assert.deepEqual([reported.answer, reported.resume, reported.halt], ["", false, true]);
		const back = after(answered, { kind: "leave" });
		assert.deepEqual([back.stage, back.answer, back.resume, back.report], ["waiting", "", false, ASKS]);
	});

	it("goes on with its pull request in its session, stopped first if a person ended it, and is back at it when it leaves the queue", () => {
		const back: RunEvent = { kind: "return", by: bob, base: "main", report: PR, answer: "Fix it.", place: 0 };
		const returned = after(at("pr", { report: PR }), back);
		assert.deepEqual([returned.resume, returned.halt, returned.by, returned.report], [true, false, bob, PR]);
		assert.deepEqual(after(returned, begin).session, S1);
		const left = after(returned, { kind: "leave" });
		assert.deepEqual([left.stage, left.resume, left.answer, left.report], ["pr", false, "", PR]);
		const stopped = after(returned, begin, { kind: "told", turn: "t2" }, { kind: "stop" }, back);
		assert.deepEqual([stopped.stage, stopped.halt, stopped.resume], ["queued", true, true]);
		assert.equal(advance(stopped, begin, NOW), undefined, "not before its session was stopped");
	});

	it("keeps a person's answer that its agent never got before any way back", () => {
		const told: RunEvent = { kind: "answer", by: bob, answer: "JSON", place: 0 };
		const failed = after(at("waiting", { report: ASKS }), told, begin, { kind: "unprepared", turn: "t2", trouble });
		assert.equal(holdsAnswer(failed), true);
		const back: RunEvent = { kind: "return", by: bob, base: "main", report: PR, answer: "Fix it.", place: 0 };
		assert.equal(advance(failed, back, NOW), undefined);
		assert.equal(after(failed, { kind: "queue", by: ann, place: 1 }).answer, "JSON");
		assert.equal(holdsAnswer(at("failed")), false);
		assert.equal(holdsAnswer(at("failed", { report: PR })), false);
	});

	it("goes into the branch its pull request goes into now, once its own session was told", () => {
		const back: RunEvent = { kind: "return", by: bob, base: "epic", report: PR, answer: "Fix it.", place: 0 };
		assert.equal(after(at("pr", { report: PR }), back).base, "epic");
		assert.equal(after(at("working"), { kind: "rebased", session: S1, base: "epic" }).base, "epic");
		assert.equal(
			advance(at("working"), { kind: "rebased", session: "s2" as SessionId, base: "epic" }, NOW),
			undefined,
		);
	});

	it("counts as working again only once its session was at rest", () => {
		const asked = after(at("working"), { kind: "report", session: S1, report: ASKS });
		assert.equal(advance(asked, { kind: "woke" }, NOW), undefined);
		const woken = after(asked, { kind: "rested" }, { kind: "woke" });
		assert.deepEqual([woken.stage, woken.report], ["working", ASKS]);
		const again = after(woken, { kind: "unsettled" });
		assert.deepEqual([again.stage, again.report, again.quiet], ["waiting", ASKS, true]);
		assert.equal(advance(at("working"), { kind: "unsettled" }, NOW), undefined, "nothing is open");
		assert.equal(after(woken, { kind: "report", session: S1, report: PR }).report, PR);
		assert.equal(advance(at("failed", { session: "" as SessionId }), { kind: "woke" }, NOW), undefined);
	});

	it("takes a report from its own session alone", () => {
		for (const session of ["s2", ""] as SessionId[]) {
			assert.equal(advance(at("working"), { kind: "report", session, report: PR }, NOW), undefined);
		}
		assert.equal(
			advance(
				at("failed", { session: "" as SessionId }),
				{ kind: "report", session: "" as SessionId, report: PR },
				NOW,
			),
			undefined,
		);
	});

	it("has its session stopped when a person ends it, before it goes", () => {
		const stopped = after(at("working"), { kind: "stop" });
		assert.equal(stopped.halt, true);
		assert.equal(advance(stopped, { kind: "closed" }, NOW), undefined);
		const nothing = after(at("working", { tree: "none" }), { kind: "stop" });
		assert.equal(advance(nothing, { kind: "closed" }, NOW), undefined);
		assert.equal(advance(after(nothing, { kind: "halted" }), { kind: "closed" }, NOW), "gone");
		assert.equal(after(at("preparing", { session: "" as SessionId }), { kind: "stop" }).halt, false);
	});
});

it("what a session's state leads to", () => {
	const fresh = { remindedAt: 0, retriedAt: 0, report: null };
	const told = { remindedAt: 5, retriedAt: 5, report: null };
	const step = (
		run: Parameters<typeof nextRunStep>[0],
		standing: Parameters<typeof nextRunStep>[1],
		forMs = 0,
		open = true,
	) => nextRunStep(run, standing, forMs, open, 60_000);
	assert.equal(step(told, "busy", 9e9), "wait", "however long");
	assert.equal(step(told, "busy", 0, false), "wait", "on a closed issue too");
	assert.equal(step(fresh, "idle", 0, false), "drop");
	assert.deepEqual([step(fresh, "idle"), step(told, "idle")], ["remind", "stall"]);
	assert.deepEqual([step(fresh, "failed", 59_999), step(fresh, "failed", 60_000)], ["wait", "retry"]);
	assert.equal(step(told, "failed"), "fail");
	assert.deepEqual([step(fresh, "stopped"), step(fresh, "gone")], ["stall", "stall"]);
	const asked = { ...fresh, report: ASKS };
	for (const standing of ["idle", "failed", "stopped", "gone"] as const) assert.equal(step(asked, standing), "ask");
	assert.deepEqual([step(asked, "busy"), step(asked, "idle", 0, false)], ["wait", "drop"]);
});

describe("names", () => {
	it("makes a branch of an issue's number and what is plain in its title", () => {
		assert.equal(branchOf(7, "Fix the parser"), "crunch/7-fix-the-parser");
		assert.equal(branchOf(7, "  --upload-pack=`id`; Überall!  "), "crunch/7-upload-pack-id-berall");
		assert.equal(branchOf(7, "修正 ../.. $()"), "crunch/7");
		const long = branchOf(7, `${"a".repeat(39)} b`);
		assert.equal(long, `crunch/7-${"a".repeat(39)}`, "no dash at the cut");
		assert.equal(worktreeOf("/wt//", 7), "/wt/7");
	});

	it("has eight more names for a branch that is taken", () => {
		const names = otherNames("crunch/7-a");
		assert.deepEqual([names[0], names.at(-1), names.length], ["crunch/7-a-2", "crunch/7-a-9", 8]);
	});

	it("passes on a branch's name only when it is plain", () => {
		for (const name of ["main", "epic/412-rows", "release_1.2"]) assert.equal(isPlainBranch(name), true, name);
		for (const name of ["-x", "a b", "a`id`", "a$(id)", "a;b", "a'b", "a..b", "/a", "a\nb", "", "ä"]) {
			assert.equal(isPlainBranch(name), false, name);
		}
	});

	it("keeps worktrees out of the clone, and odd paths out of both", () => {
		for (const inside of ["/code/app", "/code/app/", "/code//app/wt", "/code/app/.git/wt"]) {
			assert.equal(worktreesLack("/code/app/", inside), "inside", inside);
		}
		for (const odd of ["/a:b", "/a\nb", "/a\rb", "/code/wt/../app", "/./wt"]) {
			assert.equal(worktreesLack("/code/app", odd), "path", odd);
		}
		assert.equal(worktreesLack("/code/./app", "/wt"), "path");
		for (const good of ["/code/app-wt", "/code/wt", "/wt", "/code"]) {
			assert.equal(worktreesLack("/code/app", good), undefined, good);
		}
	});

	const issue = (number: number, parent?: number) => ({
		number,
		title: "",
		url: "",
		labels: [],
		blockedBy: 0,
		...(parent === undefined ? {} : { parent }),
	});
	const landed = (of: number, branch: string, inDefault = false) => ({
		issue: of,
		pull: 1,
		url: "",
		branch,
		inDefault,
	});
	const base = (merges: Snapshot["landed"], of = 1) =>
		baseOf(
			{
				repo: "a/b",
				defaultBranch: "main",
				issues: [issue(1, 10), issue(2, 10), issue(3, 10), issue(4, 11), issue(5)],
				pulls: [],
				epics: [],
				landed: merges,
			},
			of,
		);
	it("builds on the one branch an epic's other issues were merged into, while that is not in the default one", () => {
		assert.equal(base([landed(2, "epic"), landed(3, "epic")]), "epic");
		assert.equal(base([landed(2, "epic")], 5), "main", "an issue of no epic");
		assert.equal(base([landed(4, "epic")]), "main", "another epic's");
		assert.equal(base([landed(2, "epic", true)]), "main", "arrived");
		assert.equal(base([landed(2, "epic"), landed(3, "other")]), "main", "not one branch");
		assert.equal(base([]), "main");
	});
});

it("what a report lacks", () => {
	assert.equal(outcomeLacks(PR as never), undefined);
	assert.equal(outcomeLacks(ASKS as never), undefined);
	assert.match(outcomeLacks({ outcome: "pr", checked: "x", toCheck: "x" })!, /`pull`/);
	assert.match(outcomeLacks({ outcome: "pr", pull: 1, checked: "x", toCheck: " " })!, /`toCheck`/);
	assert.match(outcomeLacks({ outcome: "blocked" })!, /`blocker`/);
	assert.match(outcomeLacks({ outcome: "decision", options: ["A", "B"], pick: "A" })!, /`question`/);
	assert.match(outcomeLacks({ outcome: "decision", question: "?", options: ["A", "B"] })!, /`pick`/);
	assert.match(outcomeLacks({ outcome: "done", evidence: "\n" })!, /`evidence`/);
});

it("what is wrong with a pull request, all of it at once", () => {
	const run = { issue: 1, base: "main", branch: "crunch/1" };
	assert.deepEqual(
		pullProblems({ open: true, base: "main", branch: "crunch/1", issues: [1, 2], evidence: true }, run),
		[],
	);
	assert.equal(pullProblems({ open: false, base: "`x`", branch: "", issues: [], evidence: false }, run).length, 5);
	assert.doesNotMatch(
		pullProblems({ open: false, base: "`x`", branch: "$y", issues: [], evidence: false }, run).join(),
		/`x`|\$y/,
	);
});

it("which model builds: the chosen one or the first of the list, and never another", () => {
	const offers = (...models: string[]) => ({ rows: [offering("acme", ...models)], preset: null });
	const pick = codingModel(null, offers("claude-sonnet-5-6", "claude-opus-5-6"));
	assert.deepEqual(pick, { provider: "acme", model: "claude-opus-5-6", thinking: "medium" });
	assert.deepEqual(codingModel(null, offers("claude-sonnet-5-6"))?.thinking, "medium");
	const preset = { provider: "acme", model: "MiniMax-M4", thinking: "high" } as never;
	assert.equal(codingModel(null, { ...offers("MiniMax-M4"), preset }), null);
	assert.equal(codingModel(preset, offers("claude-opus-5-6")), null, "chosen, but gone");
	assert.equal(codingModel(preset, offers("MiniMax-M4")), preset);
});
