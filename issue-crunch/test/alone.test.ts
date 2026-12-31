// What the board shows of one number: itself, and what belongs to it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { type Alone, aloneOf, leftOf, type Own } from "../alone.ts";
import type { Epic, Issue, Pull, Remains, Run, Snapshot } from "../contract.ts";

const issue = (number: number, more: Partial<Issue> = {}): Issue => ({
	number,
	title: `Issue ${number}`,
	url: `i${number}`,
	labels: [],
	blockedBy: 0,
	...more,
});
const pull = (number: number, issues: number[]): Pull => ({
	number,
	title: `Pull ${number}`,
	url: `p${number}`,
	draft: false,
	held: false,
	base: "main",
	conflict: false,
	checks: "passed",
	issues,
});
const epic = (number: number, total: number, closed: number): Epic => ({
	number,
	title: `Epic ${number}`,
	url: `i${number}`,
	open: true,
	total,
	closed,
});
const run = (number: number, stage: Run["stage"], opened?: number): Run => ({
	issue: number,
	stage,
	since: 0 as EpochMs,
	session: `s${number}` as SessionId,
	base: "main",
	branch: `crunch/${number}`,
	worktree: `/wt/${number}`,
	answered: false,
	halting: false,
	report: opened === undefined ? null : { outcome: "pr", pull: opened, checked: "all", toCheck: "Nothing" },
	trouble: null,
});

const KNOWN = { heads: [], reviews: [], rounds: [], merges: [] };
function alone(number: number, given: Partial<Snapshot>, runs: readonly Run[] = []): Alone {
	const snapshot = { repo: "acme/app", defaultBranch: "main", issues: [], pulls: [], epics: [], landed: [], ...given };
	return aloneOf(number, snapshot, new Map(), false, runs, KNOWN);
}
const stageOf = (own: Own) => (own.kind === "row" ? own.row.stage : own.kind);

describe("one number on the board", () => {
	it("is an issue with its own row", () => {
		const { own, pulls, issues } = alone(1, { issues: [issue(1, { labels: ["ready-for-agent"] }), issue(2)] });
		assert.deepEqual([stageOf(own), pulls, issues], ["ready", [], []]);
	});

	it("is an issue whose pull request stands for it, and offers no work on the issue itself", () => {
		const given = { issues: [issue(1, { labels: ["ready-for-agent"] })], pulls: [pull(9, [1]), pull(8, [])] };
		const { own, pulls } = alone(1, given);
		assert.equal(own.kind, "issue");
		assert.deepEqual(
			pulls.map((one) => one.pull.number),
			[9],
		);
	});

	it("is an issue with the pull request its agent opened, whatever that says it closes", () => {
		const { own, pulls } = alone(1, { issues: [issue(1)], pulls: [pull(9, [])] }, [run(1, "pr", 9)]);
		assert.equal(stageOf(own), "untriaged");
		assert.deepEqual(
			pulls.map((one) => one.pull.number),
			[9],
		);
	});

	it("is a pull request with its issues, the closed ones too", () => {
		const { own, issues, about } = alone(9, { issues: [issue(1)], pulls: [pull(9, [1, 2])] });
		assert.equal(stageOf(own), "mergeable");
		assert.deepEqual(
			issues.map((one) => [one.number, one.own.kind]),
			[
				[1, "issue"],
				[2, "none"],
			],
		);
		assert.deepEqual([...about], [9, 1, 2]);
	});

	it("is an epic with its open issues", () => {
		const { own } = alone(7, { issues: [issue(7), issue(1, { parent: 7 })], epics: [epic(7, 2, 1)] });
		assert.equal(own.kind, "epic");
		assert.equal(own.kind === "epic" && own.group.rows.length, 1);
	});

	it("is an issue closed on GitHub while an agent works on it", () => {
		assert.equal(stageOf(alone(3, {}, [run(3, "working")]).own), "working");
	});

	it("is nothing when it is closed, merged or unknown", () => {
		assert.deepEqual(alone(5, { issues: [issue(1)] }).own, { kind: "none" });
	});
});

it("names what is left of it and of its issues, in this repository alone", () => {
	const left = (number: number, more: Partial<Remains> = {}) =>
		({ repo: "acme/app", issue: number, pull: 0, orphan: "", ...more }) as Remains;
	const all = [left(1), left(2, { pull: 9 }), left(3), left(1, { repo: "acme/old" })];
	assert.deepEqual(leftOf(all, "acme/app", 1, new Set([1])), [all[0]]);
	assert.deepEqual(leftOf(all, "acme/app", 9, new Set([9])), [all[1]], "of one that is merged");
});
