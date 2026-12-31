// Whether a pull request may be merged, every reason against it, and what a person is told first. Pure.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ReviewReport } from "../contract.ts";
import { type Candidate, isSamePress, MERGE_STATES, mergeBar, pressOf, speaksAgainst } from "../merge-rules.ts";

const SEEN = { head: "a", base: "main" };
const pull = (more: Partial<Candidate> = {}): Candidate => ({
	open: true,
	draft: false,
	held: false,
	conflict: false,
	checks: "passed",
	merge: "clean",
	skipped: [],
	unclear: false,
	...SEEN,
	...more,
});

it("bars one that is not what was seen, not done, held, broken, frozen or not allowed by GitHub", () => {
	assert.equal(mergeBar(pull(), SEEN, false), undefined);
	assert.equal(mergeBar(pull({ checks: "none" }), SEEN, false), undefined, "told, not barred");
	for (const [more, bar] of [
		[{ open: false }, "closed"],
		[{ head: "b" }, "moved"],
		[{ base: "epic" }, "base"],
		[{ draft: true }, "draft"],
		[{ held: true }, "held"],
		[{ conflict: true }, "conflict"],
		[{ checks: "running" }, "running"],
		[{ checks: "failed" }, "checks"],
		[{ checks: "running", unclear: true }, "unclear"],
	] as const)
		assert.equal(mergeBar(pull(more), SEEN, false), bar);
	assert.equal(mergeBar(pull(), SEEN, true), "frozen");
	assert.equal(mergeBar(pull({ merge: "unknown" }), SEEN, true), "frozen", "no waiting for what can't be");
	assert.deepEqual(
		MERGE_STATES.map((merge) => mergeBar(pull({ merge }), SEEN, false)),
		[undefined, undefined, "unstable", "behind", "blocked", "conflict", "unknown"],
	);
});

it("tells all that speaks against it", () => {
	const report: ReviewReport = {
		...SEEN,
		findings: [],
		checked: "All",
		byHand: "",
		session: "s1" as SessionId,
	};
	const blocking = { kind: "blocking", wrong: "x", shown: "y" } as const;
	const against = (more: Partial<ReviewReport> | null, on: Partial<Candidate> = {}, atWork = false) =>
		speaksAgainst(pull(on), more === null ? undefined : { report: { ...report, ...more } }, atWork);
	assert.deepEqual(against({}), []);
	assert.deepEqual(against(null), ["unreviewed"]);
	assert.deepEqual(speaksAgainst(pull(), { report: null }, false), ["unreviewed"], "one that is under way");
	assert.deepEqual(against({}, { head: "b" }), ["outdated"]);
	assert.deepEqual(against({}, { base: "epic" }), ["outdated"]);
	assert.deepEqual(against({ findings: [{ ...blocking, kind: "remark" }] }), []);
	assert.deepEqual(against({ findings: [blocking], byHand: "Try it" }, { checks: "none", head: "b" }, true), [
		"atWork",
		"outdated",
		"blocking",
		"noChecks",
	]);
});

it("covers what the person was shown and nothing else: no more, no less, and no other review", () => {
	const report = (more: Partial<ReviewReport> = {}) => ({
		report: { ...SEEN, findings: [], checked: "All", byHand: "", session: "s1" as SessionId, ...more },
	});
	const shown = pressOf(9, pull({ skipped: ["unit", "lint"] }), report(), false);
	const same = (other: Parameters<typeof pressOf>) => isSamePress(shown, pressOf(...other));
	const now = pull({ skipped: ["lint", "unit"] });
	assert.equal(same([9, now, report(), false]), true);
	assert.equal(same([9, now, report({ checked: "The same report" }), false]), true);
	for (const [what, other] of [
		["another session's", [9, now, report({ session: "s2" as SessionId }), false]],
		["one for another commit", [9, now, report({ head: "b" }), false]],
		["one for another branch", [9, now, report({ base: "epic" }), false]],
		["none", [9, now, undefined, false]],
		["its agent at work", [9, now, report(), true]],
		["no checks", [9, { ...now, checks: "none" }, report(), false]],
		["one skipped check less", [9, { ...now, skipped: ["unit"] }, report(), false]],
		["another pull request", [8, now, report(), false]],
	] as const)
		assert.equal(same([...other]), false, what);
	const told = pressOf(9, pull({ checks: "none" }), undefined, false);
	assert.equal(
		isSamePress(told, pressOf(9, pull(), undefined, false)),
		false,
		"less speaks against it than was shown",
	);
});
