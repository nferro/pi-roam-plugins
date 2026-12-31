// Which list each row belongs in, and the same rows by epic.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Head, Issue, Judged, Merge, Pull, Review, Run, Snapshot, Triaged } from "../contract.ts";
import { groupsOf, issueStage, keptOf, pullStage, type Row, rowsOf, sectionsOf } from "../sections.ts";

const issue = (number: number, more: Partial<Issue> = {}): Issue => ({
	number,
	title: `Issue ${number}`,
	url: `u${number}`,
	labels: [],
	blockedBy: 0,
	...more,
});
const pull = (number: number, more: Partial<Pull> = {}): Pull => ({
	number,
	title: `Pull ${number}`,
	url: `p${number}`,
	draft: false,
	held: false,
	base: "main",
	conflict: false,
	checks: "passed",
	issues: [],
	...more,
});
const snapshot = (more: Partial<Snapshot>): Snapshot => ({
	repo: "acme/app",
	defaultBranch: "main",
	issues: [],
	pulls: [],
	epics: [],
	landed: [],
	...more,
});
const numbers = (rows: readonly Row[]) => rows.map((row) => (row.kind === "pull" ? row.pull.number : row.issue.number));

describe("an issue's stage", () => {
	const landed = { issue: 1, pull: 2, url: "p2", branch: "epic", inDefault: false };
	it("never offers work already merged, whatever its label says", () => {
		const ready = issue(1, { labels: ["ready-for-agent"] });
		assert.equal(issueStage(ready, undefined), "ready");
		assert.equal(issueStage(ready, landed), "landed");
		assert.equal(issueStage(ready, { ...landed, inDefault: true }), "built");
	});
	it("puts an open blocker before the label", () => {
		assert.equal(issueStage(issue(1, { labels: ["ready-for-agent"], blockedBy: 1 }), undefined), "blocked");
	});
	it("takes an issue with no triage label as not triaged", () => {
		assert.equal(issueStage(issue(1, { labels: ["bug"] }), undefined), "untriaged");
	});
});

it("puts a held or draft pull request out of the way before anything it fails", () => {
	assert.equal(pullStage(pull(1, { held: true, conflict: true })), "held");
	assert.equal(pullStage(pull(1, { draft: true, checks: "failed" })), "draft");
	assert.equal(pullStage(pull(1, { conflict: true })), "conflict");
	assert.equal(pullStage(pull(1, { checks: "running" })), "running");
	assert.equal(pullStage(pull(1, { checks: "none" })), "mergeable");
});

describe("a frozen default branch", () => {
	const board = snapshot({
		pulls: [
			pull(1),
			pull(2, { base: "epic/rows" }),
			pull(3, { conflict: true }),
			pull(4, { checks: "failed" }),
			pull(5, { checks: "running" }),
			pull(6, { draft: true }),
			pull(7, { held: true }),
			pull(8, { checks: "none" }),
		],
	});
	const stages = (frozen: boolean) => rowsOf(board, undefined, frozen).map(({ stage }) => stage);

	it("holds back what could be merged into it, and nothing else", () => {
		const others = ["mergeable", "conflict", "failed", "running", "draft", "held"];
		assert.deepEqual(stages(false), ["mergeable", ...others, "mergeable"]);
		assert.deepEqual(stages(true), ["frozen", ...others, "frozen"]);
	});

	it("moves them from what needs someone to what is on hold, by epic too", () => {
		const { needsYou, held } = sectionsOf(board, undefined, true);
		assert.deepEqual(
			[numbers(needsYou), numbers(held)],
			[
				[2, 3, 4],
				[1, 7, 8],
			],
		);
		const [loose] = groupsOf(board, undefined, true);
		assert.equal(loose?.rows.filter(({ stage }) => stage === "frozen").length, 2);
	});
});

it("shows an issue with an open pull request once, as the pull request, and no epic as a row", () => {
	const board = snapshot({
		issues: [issue(1), issue(2), issue(3)],
		pulls: [pull(10, { issues: [1] })],
		epics: [{ number: 3, title: "Epic", url: "u3", open: true, total: 1, closed: 0 }],
	});
	assert.deepEqual(numbers(rowsOf(board)), [10, 2]);
	assert.deepEqual(numbers([...sectionsOf(board).needsYou]), [10]);
});

it("shows an epic as a row once its sub-issues are closed, under its triage label if it has one", () => {
	const epic = (number: number, closed: number) => ({ number, title: "Epic", url: "u", open: true, total: 2, closed });
	const board = snapshot({
		issues: [issue(1), issue(2), issue(3, { labels: ["ready-for-human"] })],
		epics: [epic(1, 1), epic(2, 2), epic(3, 2)],
	});
	const { built, person } = sectionsOf(board);
	assert.deepEqual([numbers([...built]), numbers([...person])], [[2], [3]]);
	assert.equal(rowsOf(board).length, 2, "the one under way is a heading only");
	assert.deepEqual(
		groupsOf(board).map(({ epic: of }) => of?.number),
		[1, undefined],
	);
});

it("groups by epic, a pull request with the epic of the issue it closes, and no epic last", () => {
	const epic = { number: 9, title: "Epic", url: "u9", open: true, total: 4, closed: 1 };
	const done = { number: 8, title: "Closed epic", url: "u8", open: false, total: 1, closed: 1 };
	const board = snapshot({
		issues: [
			issue(1, { parent: 9 }),
			issue(2, { parent: 9, labels: ["ready-for-agent"] }),
			issue(3),
			issue(4, { parent: 9 }),
		],
		pulls: [pull(10, { issues: [1] })],
		epics: [epic, done],
	});
	assert.deepEqual(
		groupsOf(board).map(({ epic: of, rows }) => [of?.number, numbers([...rows])]),
		[
			[9, [10, 2, 4]],
			[undefined, [3]],
		],
	);
});

describe("what triage left on the board", () => {
	const judged = (verdict: Judged["verdict"], question?: string): Judged => ({
		verdict,
		evidence: "Said in the comments.",
		confidence: "high",
		session: "s1" as SessionId,
		...(question === undefined ? {} : { question }),
	});
	const triaged = (issue: number, stage: Triaged["stage"], first: Judged, more: Partial<Triaged> = {}): Triaged => ({
		issue,
		stage,
		first,
		second: null,
		trouble: "none",
		session: "" as SessionId,
		chosen: "first",
		problem: "none",
		own: null,
		...more,
	});

	it("marks an applied decision, device or hold for a person, with the question, whatever its labels", () => {
		const kept = keptOf([
			triaged(1, "applied", judged("decision", "Tabs or windows?")),
			triaged(2, "applied", judged("hold")),
			triaged(3, "applied", judged("done"), { second: judged("device", "Try it on a phone"), chosen: "second" }),
			triaged(4, "applied", judged("ready")),
			triaged(5, "judged", judged("decision", "Not applied yet")),
		]);
		const { person, untriaged } = sectionsOf(snapshot({ issues: [1, 2, 3, 4, 5].map((one) => issue(one)) }), kept);
		assert.deepEqual(numbers(person), [1, 2, 3]);
		assert.deepEqual(
			person.map((row) => (row.kind === "issue" ? [row.kept?.as, row.kept?.note] : [])),
			[
				["decision", "Tabs or windows?"],
				["hold", "Said in the comments."],
				["device", "Try it on a phone"],
			],
		);
		assert.deepEqual(numbers(untriaged), [4, 5]);
	});

	it("keeps a person's own verdict over the agents', and their note without calling for anyone", () => {
		const own = (verdict: "ready" | "hold", evidence: string) =>
			({ chosen: "own", own: { verdict, evidence } }) as const;
		const kept = keptOf([
			triaged(1, "applied", judged("decision", "Tabs or windows?"), own("hold", "")),
			triaged(2, "applied", judged("decision", "Which one?"), own("ready", "Start with the parser.")),
			triaged(3, "applied", judged("decision", "Which one?"), own("ready", "")),
		]);
		const issues = [issue(1), issue(2, { labels: ["ready-for-agent"] }), issue(3)];
		const { person, ready, untriaged } = sectionsOf(snapshot({ issues }), kept);
		assert.deepEqual([numbers(person), numbers(ready), numbers(untriaged)], [[1], [2], [3]]);
		assert.deepEqual(kept.get(1), { as: "hold", note: "" });
		assert.equal(ready[0]?.kind === "issue" && ready[0].kept?.note, "Start with the parser.");
	});

	it("says less than work that is merged, or another issue that blocks it", () => {
		const kept = { as: "hold", note: "" } as const;
		const landed = { issue: 1, pull: 2, url: "p2", branch: "epic", inDefault: true };
		assert.equal(issueStage(issue(1), landed, undefined, kept), "built");
		assert.equal(issueStage(issue(1, { blockedBy: 1 }), undefined, undefined, kept), "blocked");
	});
});

describe("the issues agents build", () => {
	const run = (number: number, stage: Run["stage"], more: Partial<Run> = {}): Run => ({
		issue: number,
		stage,
		since: 0 as Run["since"],
		session: "" as SessionId,
		base: "main",
		branch: `crunch/${number}`,
		worktree: "",
		answered: false,
		halting: false,
		report: null,
		trouble: null,
		...more,
	});
	const ready = (number: number) => issue(number, { labels: ["ready-for-agent"] });

	it("are listed by what they ask for, before the pull requests, and the queue in its order", () => {
		const board = snapshot({
			issues: [1, 2, 3, 4, 5, 6, 7, 8].map(ready),
			pulls: [pull(20), pull(21, { draft: true })],
		});
		const runs = [
			run(8, "queued"),
			run(1, "waiting"),
			run(2, "failed"),
			run(3, "stalled"),
			run(4, "preparing"),
			run(5, "working"),
			run(6, "queued"),
		];
		const { needsYou, working, next, ready: left } = sectionsOf(board, new Map(), false, runs);
		assert.deepEqual([needsYou, working, next, left].map(numbers), [[1, 2, 3, 20], [4, 5, 21], [8, 6], [7]]);
		assert.deepEqual(
			needsYou.map(({ stage }) => stage),
			["waiting", "runFailed", "stalled", "mergeable"],
		);
	});

	it("link a pull request to the run that opened it, and leave a stopped run on its issue's own row", () => {
		const opened = run(1, "pr", { report: { outcome: "pr", pull: 20 } });
		const board = snapshot({ issues: [ready(1), ready(2)], pulls: [pull(20, { issues: [1] })] });
		const rows = rowsOf(board, new Map(), false, [opened, run(2, "stopped")]);
		assert.deepEqual(
			rows.map(({ stage, run: its }) => [stage, its?.issue]),
			[
				["mergeable", 1],
				["ready", 2],
			],
		);
		// Closed without a merge: the issue can be queued again.
		const [again] = rowsOf(snapshot({ issues: [ready(1)] }), new Map(), false, [opened]);
		assert.deepEqual([again?.stage, again?.run?.stage], ["ready", "pr"]);
	});

	it("show while an agent is at work, with a pull request open already or the issue closed", () => {
		const board = snapshot({ issues: [ready(1)], pulls: [pull(20, { issues: [1] })] });
		const rows = rowsOf(board, new Map(), false, [run(1, "working"), run(9, "working")]);
		assert.deepEqual(numbers(rows), [1, 9, 20]);
		assert.equal(rows[1]?.kind === "issue" && rows[1].issue.url, "https://github.com/acme/app/issues/9");
	});
});

describe("a pull request with a review", () => {
	const NONE = { heads: [], reviews: [], rounds: [], merges: [] };
	const head: Head = { pull: 20, head: "a", merge: "clean", skipped: [], unclear: false };
	const review = (more: Partial<Review> = {}): Review => ({
		pull: 20,
		issue: 1,
		stage: "reviewed",
		since: 0 as Review["since"],
		head: "a",
		base: "main",
		session: "" as SessionId,
		trouble: null,
		report: { head: "a", base: "main", findings: [], checked: "All", byHand: "", session: "" as SessionId },
		answers: [],
		before: null,
		due: false,
		returned: "",
		...more,
	});
	const found = review().report!;
	const blocked = { ...found, findings: [{ kind: "blocking", wrong: "x", shown: "y" } as const] };
	const run = (stage: Run["stage"]): Run => ({
		issue: 1,
		stage,
		since: 0 as Run["since"],
		session: "" as SessionId,
		base: "main",
		branch: "",
		worktree: "",
		answered: false,
		halting: false,
		report: stage === "pr" ? { outcome: "pr", pull: 20 } : null,
		trouble: null,
	});
	type Given = { pull?: Partial<Pull>; head?: Partial<Head>; review?: Review; run?: Run; merge?: Merge["stage"] };
	const stage = (given: Given, frozen = false) => {
		const board = snapshot({ pulls: [pull(20, given.pull)] });
		const merge = { pull: 20, head: "a", base: "main", problem: "none", detail: "" } as const;
		const known = {
			heads: [{ ...head, ...given.head }],
			rounds: [],
			reviews: given.review === undefined ? [] : [given.review],
			merges: given.merge === undefined ? [] : [{ ...merge, stage: given.merge }],
		};
		const row = rowsOf(board, new Map(), frozen, given.run === undefined ? [] : [given.run], known).at(-1)!;
		const list = Object.entries(
			sectionsOf(board, new Map(), frozen, given.run === undefined ? [] : [given.run], known),
		);
		return [row.stage, list.find(([, rows]) => rows.some((one) => one.kind === "pull"))![0]];
	};

	it("stands where its review, its agent or a merge has it", () => {
		for (const [given, expected] of [
			[{}, ["mergeable", "needsYou"]],
			[{ review: review() }, ["reviewed", "needsYou"]],
			[{ review: review({ stage: "queued" }), pull: { conflict: true } }, ["reviewing", "working"]],
			[{ review: review({ report: blocked }) }, ["findings", "needsYou"]],
			[{ review: review({ report: { ...blocked, head: "b" } }) }, ["mergeable", "needsYou"]],
			[{ review: review({ stage: "failed", report: null }) }, ["reviewFailed", "needsYou"]],
			[{ review: review({ stage: "failed", report: null, head: "b" }) }, ["mergeable", "needsYou"]],
			[{ run: run("pr") }, ["reviewing", "working"]],
			[{ run: run("pr"), review: review({ report: blocked, due: true }) }, ["reviewing", "working"]],
			[{ run: run("pr"), pull: { checks: "running" } }, ["running", "working"]],
			[
				{ run: run("working"), review: review({ returned: "conflict" }), pull: { conflict: true } },
				["returned", "working"],
			],
			[
				{ run: run("stopped"), review: review({ returned: "conflict" }), pull: { conflict: true } },
				["conflict", "needsYou"],
			],
			[{ run: run("pr"), pull: { checks: "running" }, head: { unclear: true } }, ["unclear", "needsYou"]],
			[{ review: review(), pull: { checks: "running" }, head: { unclear: true } }, ["unclear", "needsYou"]],
			[{ review: review(), pull: { held: true } }, ["held", "held"]],
			[{ review: review(), head: { merge: "behind" } }, ["barred", "needsYou"]],
			[{ review: review(), merge: "asked" }, ["merging", "working"]],
			[{ review: review(), merge: "refused" }, ["reviewed", "needsYou"]],
		] as const)
			assert.deepEqual(stage(given as Given), expected, JSON.stringify(given));
	});

	it("is a person's turn once they took it from the queue, whatever became of what it went back for", () => {
		const given = {
			run: run("pr"),
			review: review({ stage: "none", report: null, returned: "failed" }),
		};
		assert.deepEqual(stage(given), ["mergeable", "needsYou"]);
	});

	it("waits under a freeze only once there is nothing else to do", () => {
		assert.deepEqual(stage({ review: review() }, true), ["frozen", "held"]);
		assert.deepEqual(stage({ review: review({ report: blocked }) }, true), ["findings", "needsYou"]);
		assert.deepEqual(stage({ run: run("pr") }, true), ["reviewing", "working"]);
	});

	it("stands as before on a board that knows no commits yet", () => {
		const [row] = rowsOf(snapshot({ pulls: [pull(20)] }), new Map(), false, [run("pr")], NONE);
		assert.equal(row?.stage, "mergeable");
	});
});
