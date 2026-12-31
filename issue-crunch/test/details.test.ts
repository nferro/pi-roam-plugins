// What the agents' tool `details` tells of one issue or pull request: why it is where it is, in the page's words, whose words the
// rest is, and that it stays short whatever is in it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import type { BoardNow } from "../contract.ts";
import { detailsOf, TOKENS_MAX, tokensOf } from "../details.ts";
import { Details } from "../details-shape.ts";
import { because, WHYS } from "../keep-rules.ts";
import { AT, board, commit, head, issue, left, pull, report, review, run, session, triaged } from "./board-now.ts";

/** The details of `number`, which are always of their shape. */
function details(now: BoardNow, number: number): Details {
	const found = detailsOf(now, number);
	checkValue(Details, found);
	return found;
}

describe("why it is there", () => {
	it("says what an issue waits for, and what belongs with it", () => {
		const epics = [{ number: 9, title: "Epic", url: "", open: true, total: 3, closed: 1 }];
		const now = board({ snapshot: { issues: [issue(2, { blockedBy: 2, parent: 9 })], epics } });
		const { list, page, why, related, kind } = details(now, 2);
		assert.deepEqual([kind, list, page], ["issue", "blocked", "Blocked by another issue: Blocked"]);
		assert.deepEqual(why, ["Waits for 2 open issues"]);
		assert.deepEqual(related.epic, { number: 9, title: "Epic", open: true, closed: 1, total: 3 });
		assert.deepEqual(details(now, 9).related.issues, [
			{ number: 2, title: "Issue 2", list: "blocked", stage: "blocked" },
		]);
	});

	it("shows an agent's question with its options, and its place in the queue", () => {
		const asks = { outcome: "decision", question: "JSON or YAML?", options: ["JSON", "YAML"], pick: "JSON" } as const;
		const now = board({
			snapshot: { issues: [1, 2, 3].map((one) => issue(one)) },
			runs: [
				run(1, { stage: "waiting", report: { ...asks, options: [...asks.options] } }),
				run(2, { stage: "queued" }),
				run(3, { stage: "queued" }),
			],
			queue: { paused: 7, left: [{ issue: 1, why: "blocked" }] },
		});
		const asked = details(now, 1);
		assert.deepEqual(asked.work?.report, { by: "agent", ...asks });
		assert.equal(asked.work?.since, "2026-12-30T09:30Z");
		assert.deepEqual(asked.why, ["#1 is blocked by another issue."]);
		const queued = details(now, 3);
		assert.equal(queued.work?.place, 2);
		assert.deepEqual(queued.why, ["The queue is paused because #7 failed. Nothing starts until you resume it."]);
	});

	it("says what went wrong in the page's words, with git's own beside it", () => {
		const trouble = { step: "fetch", detail: "fatal: no route to host" } as const;
		const now = board({ snapshot: { issues: [issue(1)] }, runs: [run(1, { stage: "failed", trouble })] });
		assert.deepEqual(details(now, 1).work?.failed, {
			why: "git fetch failed.",
			output: { by: "machine", text: "fatal: no route to host" },
		});
	});

	it("shows both looks of triage, a person's own, and what failed", () => {
		const look = { confidence: "high", session: session("t1") } as const;
		const now = board({
			snapshot: { issues: [issue(1)] },
			triaged: [
				triaged(1, {
					first: { ...look, verdict: "done", evidence: "In abc." },
					second: { ...look, verdict: "duplicate", duplicateOf: 4, evidence: "See #4.", question: "Which?" },
					own: { verdict: "hold", evidence: "After the release" },
					problem: "limited",
				}),
			],
		});
		const { triage } = details(now, 1);
		assert.deepEqual(
			triage?.looks.map(({ look, verdict, evidence }) => [look, verdict, evidence.by]),
			[
				["first", "done", "agent"],
				["second", "duplicate", "agent"],
			],
		);
		assert.deepEqual(triage?.own, { verdict: "hold", note: { by: "person", text: "After the release" } });
		assert.deepEqual(triage?.problems, ["GitHub's rate limit is used up. Try again in a few minutes."]);
	});

	const FOUND = [
		{ kind: "remark", wrong: "A name.", shown: "Read it" },
		{ kind: "blocking", file: "a.ts", line: 4, wrong: "It throws.", shown: "f('')" },
	] as const;

	it("shows a review with every finding, whether it is about the newest commit, and why it waits for a person", () => {
		const now = board({
			snapshot: { issues: [issue(1)], pulls: [pull(11, { issues: [1] })] },
			runs: [run(1, { stage: "pr", report: { outcome: "pr", pull: 11, checked: "npm test", toCheck: "The iPad" } })],
			heads: [head(11, { skipped: ["ui"] })],
			reviews: [
				review(11, {
					issue: 1,
					report: report(11, { findings: [...FOUND], byHand: "Open it" }),
					answers: [{ to: "conflict", text: "Merged main." }],
				}),
			],
			rounds: [{ issue: 1, findingsBack: 2, fixesBack: 1 }],
			merges: [{ pull: 11, stage: "refused", head: commit(11), base: "main", problem: "refused", detail: "Nope" }],
			merged: [{ pull: 5, at: AT }],
		});
		const found = details(now, 11);
		assert.deepEqual([found.list, found.row?.stage], ["needsYou", "findings"]);
		assert.deepEqual(found.review?.report?.findings, [
			{ kind: "blocking", at: "a.ts:4", wrong: "It throws.", shown: "f('')" },
			{ kind: "remark", wrong: "A name.", shown: "Read it" },
		]);
		assert.equal(found.review?.report?.isNewest, true);
		assert.deepEqual(found.review?.wentBack, { forFindings: 2, forChecksAndConflicts: 1, atMost: 2 });
		assert.deepEqual(found.review?.answers, [{ to: "conflict", by: "agent", text: "Merged main." }]);
		assert.match(found.why.join(" "), /went back to its agent twice already/);
		assert.deepEqual(found.merge?.against, ["The review found things to fix first."]);
		assert.deepEqual(found.merge?.skipped, ["ui"]);
		assert.deepEqual(found.merge?.lastPress, {
			stage: "refused",
			what: "GitHub did not merge it:",
			said: { by: "github", text: "Nope" },
		});
		assert.equal(found.work?.report?.toCheck, "The iPad");
		assert.deepEqual(found.related.issues, [{ number: 1, title: "Issue 1" }]);

		const its = details(now, 1);
		assert.deepEqual(its.why, ["The board shows its pull request in its place."]);
		assert.deepEqual(its.related.pulls, [{ number: 11, title: "Pull 11", list: "needsYou", stage: "findings" }]);

		const moved = details({ ...now, heads: [head(11, { head: commit(12) })] }, 11);
		assert.equal(moved.review?.report?.isNewest, false);
		assert.deepEqual(moved.merge?.against, [
			"The review is older than the last change.",
			"The review found things to fix first.",
		]);
		assert.match(moved.merge?.lastPress?.what ?? "", /another commit/);
	});

	it("says what bars a merge now: conflicts, a freeze, GitHub's rules", () => {
		const bar = (more: Parameters<typeof pull>[1], merge: Parameters<typeof head>[1] = {}, frozen = false) =>
			details(board({ snapshot: { pulls: [pull(11, more)] }, heads: [head(11, merge)], frozen }), 11);
		assert.equal(bar({ conflict: true }).merge?.bar, "Not merged: it has conflicts.");
		const frozen = bar({}, {}, true);
		assert.deepEqual([frozen.list, frozen.why], ["held", ["main is frozen"]]);
		assert.equal(frozen.merge?.bar, "Not merged: its branch is frozen.");
		const blocked = bar({}, { merge: "blocked" });
		assert.deepEqual(blocked.why, ["GitHub's rules for this branch don't allow the merge yet."]);
		assert.equal(bar({}).merge?.bar, undefined);
	});

	it("says what is left on a machine, and why it stays", () => {
		const now = board({
			remains: [
				left(1, { pull: 11, why: [because("changed", "", ["a.ts", "b.ts"], 30), because("git", "fatal: busy")] }),
				left(1, { repo: "acme/other", orphan: "x" }),
			],
			merged: [{ pull: 11, at: AT }],
		});
		for (const number of [1, 11]) {
			const { left: there, kind, why } = details(now, number);
			assert.equal(kind, "unknown");
			assert.match(why[0]!, /not among the open issues/);
			assert.deepEqual(there, [
				{
					issue: 1,
					folder: "/wt/1",
					branch: "crunch/1",
					checkedAt: "2026-12-30T09:30Z",
					why: [
						{ reason: "30 files not committed:", names: ["a.ts", "b.ts"], more: 28 },
						{ reason: "git refused, or could not finish:", output: { by: "machine", text: "fatal: busy" } },
					],
				},
			]);
		}
		assert.equal(details(now, 11).mergedAt, "2026-12-30T09:30Z");
	});

	it("knows a number that the board has nothing of, and a board that read nothing", () => {
		assert.deepEqual(Object.keys(details(board({}), 77)), ["number", "kind", "why", "related"]);
		assert.deepEqual(details({ ...board({}), snapshot: null }, 1).why, ["The board has not read GitHub yet."]);
	});
});

/** The most that every text may hold, by what the server takes and GitHub gives, made of `sign`. */
function fullest(sign: string): BoardNow {
	const text = (length: number) => sign.repeat(Math.ceil(length / sign.length)).slice(0, length);
	const names = (count: number, length: number) => Array.from({ length: count }, (_, at) => `${at}${text(length)}`);
	const look = { confidence: "medium", evidence: text(2_000), question: text(1_000), duplicateOf: 4_000 } as const;
	const said = {
		pull: 11,
		checked: text(4_000),
		toCheck: text(4_000),
		blocker: text(4_000),
		question: text(4_000),
		options: names(10, 990),
		pick: text(1_000),
		evidence: text(2_000),
	};
	const finding = { file: text(500), line: 12_345, wrong: text(3_000), shown: text(3_000) };
	const findings = Array.from(
		{ length: 40 },
		(_, at) => ({ ...finding, kind: at % 2 === 0 ? "blocking" : "remark" }) as const,
	);
	const its = report(11, { base: text(250), findings, checked: text(6_000), byHand: text(4_000) });
	const answers = (["findings", "failed", "conflict", "findings"] as const).map((to) => ({ to, text: text(8_000) }));
	const issues = Array.from({ length: 60 }, (_, at) =>
		issue(at + 1, { title: text(256), labels: names(30, 50), parent: 900 }),
	);
	const epic = { number: 900, title: text(256), url: "", open: true, total: 90, closed: 10 };
	const why = WHYS.map((kind) => because(kind, text(4_000), names(30, 4_000), 20_000));
	return board({
		snapshot: {
			issues: [...issues, issue(900, { title: text(256) })],
			pulls: [
				pull(11 + 100, { title: text(256), base: text(250), issues: issues.map(({ number }) => number) }),
				...Array.from({ length: 50 }, (_, at) => pull(200 + at, { title: text(256), issues: [1] })),
			],
			epics: [epic],
		},
		triaged: [
			triaged(1, {
				first: { ...look, verdict: "duplicate", session: session(text(36)) },
				second: { ...look, verdict: "duplicate", session: session(text(36)) },
				own: { verdict: "duplicate", evidence: text(2_000), duplicateOf: 9 },
				trouble: "stalled",
				problem: "label",
			}),
		],
		runs: [
			run(1, {
				stage: "failed",
				branch: text(250),
				base: text(250),
				worktree: text(500),
				halting: true,
				report: { outcome: "pr", ...said, pull: 111 },
				trouble: { step: "folderTaken", detail: text(4_000) },
			}),
		],
		queue: { paused: 0, left: [{ issue: 1, why: "base" }] },
		heads: [head(111, { skipped: names(100, 250), merge: "blocked", unclear: true })],
		reviews: [
			review(111, {
				issue: 1,
				stage: "failed",
				trouble: { step: "queuer", detail: text(4_000) },
				report: its,
				answers,
				before: { report: its, answer: text(16_000) },
				returned: "findings",
			}),
		],
		rounds: [{ issue: 1, findingsBack: 2, fixesBack: 2 }],
		merges: [
			{ pull: 111, stage: "refused", head: commit(111), base: text(250), problem: "refused", detail: text(500) },
		],
		merged: [{ pull: 111, at: AT }],
		remains: [1, 2, 3, 4].map((at) =>
			left(1, { orphan: `${at}`, pull: 111, worktree: text(500), branch: text(250), why }),
		),
	});
}

describe("its size", () => {
	for (const [what, sign] of [
		["English", "The parser reads one line too many. "],
		["quotes and line ends", '"\n\\'],
		["Chinese", "解析器多读了一行"],
		["emoji", "🧨"],
	] as const) {
		it(`stays below its limit with every text as long as it may be, in ${what}`, () => {
			for (const number of [1, 111, 900]) {
				const now = fullest(sign);
				const found = details(now, number);
				const answer = JSON.stringify(found);
				const tokens = tokensOf(answer);
				console.log(
					`# ${what} #${number}: ${answer.length} characters, about ${tokens} tokens, cut at ${found.cutAt}`,
				);
				assert.ok(tokens <= TOKENS_MAX, `${tokens} tokens`);
				assert.ok(found.cutAt !== undefined);
				assert.ok(answer.isWellFormed(), "no half sign");
			}
		});
	}

	it("says what was cut and by how much, and names every finding where that is possible", () => {
		const now = fullest("The parser reads one line too many. ");
		const { report: its } = details(now, 111).review!;
		assert.match(its!.checked, /… \[\+\d+\]$/);
		const kept = its!.checked.replace(/… \[\+\d+\]$/, "").length;
		assert.equal(Number(/\[\+(\d+)\]$/.exec(its!.checked)![1]) + kept, 6_000);
		assert.equal(its!.findings.length + (its!.moreFindings ?? 0), 40);
	});

	it("names every finding of the longest review there may be, with all that its agent said", () => {
		const { runs, reviews, remains, ...now } = fullest("The parser reads one line too many. ");
		const [work] = runs;
		const usual = {
			stage: "pr",
			branch: "crunch/1-fix-the-parser",
			base: "main",
			worktree: "/wt/1",
			trouble: null,
		} as const;
		const found = details({ ...now, reviews, remains: [], runs: [{ ...work!, ...usual, halting: false }] }, 111);
		assert.equal(remains.length, 4);
		assert.equal(found.review?.report?.findings.length, 40);
		assert.equal(found.review?.report?.moreFindings, undefined);
	});

	it("cuts nothing of what usually is there", () => {
		const findings = Array.from({ length: 6 }, () => ({
			kind: "remark" as const,
			wrong: "a ".repeat(150),
			shown: "b ".repeat(100),
		}));
		const now = board({
			snapshot: { pulls: [pull(11)] },
			heads: [head(11)],
			reviews: [review(11, { report: report(11, { findings }) })],
		});
		const found = details(now, 11);
		assert.equal(found.cutAt, undefined);
		assert.equal(
			found.review?.report?.findings.every(({ shown }) => shown !== undefined),
			true,
		);
	});
});
