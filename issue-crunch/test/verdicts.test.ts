// What each verdict does on GitHub, the comment it posts, and when two looks agree.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	agree,
	closes,
	commentOf,
	effectOf,
	type Finding,
	labelsToRemove,
	lacks,
	OWN_VERDICTS,
	ownLacks,
	ownOf,
	startingText,
	VERDICTS,
} from "../verdicts.ts";

const finding = (more: Partial<Finding>): Finding => ({
	verdict: "ready",
	evidence: "src/a.ts:1",
	confidence: "high",
	...more,
});

describe("applying a verdict", () => {
	it("closes, labels, remembers or does nothing, as the table says", () => {
		assert.deepEqual(Object.fromEntries(VERDICTS.map((verdict) => [verdict, Object.values(effectOf(verdict))])), {
			done: ["close", "COMPLETED"],
			obsolete: ["close", "NOT_PLANNED"],
			duplicate: ["close", "NOT_PLANNED"],
			ready: ["label", "ready-for-agent"],
			decision: ["label", "ready-for-human"],
			device: ["label", "ready-for-human"],
			info: ["label", "needs-info"],
			hold: ["remember"],
			unsure: ["none"],
		});
		assert.deepEqual(VERDICTS.filter(closes), ["done", "obsolete", "duplicate"]);
	});

	it("takes off the other triage labels the issue carries, and no other label", () => {
		const labels = ["bug", "needs-triage", "ready-for-human", "ready-for-agent", "needs-info-soon"];
		assert.deepEqual(labelsToRemove(labels, "ready-for-agent"), ["needs-triage", "ready-for-human"]);
		assert.deepEqual(labelsToRemove(["bug"], "needs-info"), []);
	});

	it("comments on a close alone, and names the other issue of a duplicate", () => {
		assert.equal(
			commentOf(finding({ verdict: "done" }), "trunk"),
			"Closing as completed: the work is in `trunk`.\n\nsrc/a.ts:1",
		);
		assert.match(
			commentOf(finding({ verdict: "duplicate", duplicateOf: 12 }), "main"),
			/^Closing as not planned: #12 /,
		);
		for (const verdict of VERDICTS) assert.equal(commentOf(finding({ verdict }), "main") !== "", closes(verdict));
	});
});

describe("two looks", () => {
	it("agree on the same verdict, a duplicate on the same other issue too", () => {
		const done = finding({ verdict: "done" });
		assert.equal(agree(done, finding({ verdict: "done", evidence: "another way", confidence: "low" })), true);
		assert.equal(agree(done, finding({ verdict: "obsolete" })), false);
		const of = (duplicateOf: number) => finding({ verdict: "duplicate", duplicateOf });
		assert.deepEqual([agree(of(1), of(1)), agree(of(1), of(2))], [true, false]);
	});
});

describe("a report", () => {
	it("lacks what its verdict needs, or nothing", () => {
		assert.equal(lacks(1, finding({})), undefined);
		assert.match(lacks(1, finding({ evidence: " \n" })) ?? "", /evidence/);
		assert.match(lacks(1, finding({ verdict: "info" })) ?? "", /question/);
		assert.match(lacks(1, finding({ verdict: "duplicate" })) ?? "", /duplicateOf/);
		assert.match(lacks(1, finding({ verdict: "duplicate", duplicateOf: 1 })) ?? "", /itself/);
		assert.equal(lacks(1, finding({ verdict: "duplicate", duplicateOf: 2 })), undefined);
	});
});

describe("a person's own verdict", () => {
	it("is any that changes something", () => {
		assert.deepEqual(
			VERDICTS.filter((verdict) => effectOf(verdict).kind !== "none"),
			[...OWN_VERDICTS],
		);
	});

	it("needs a text to close, a duplicate another issue's number, and the others nothing", () => {
		for (const verdict of OWN_VERDICTS) {
			const lack = ownLacks(1, { verdict, evidence: " ", duplicateOf: 2 });
			assert.equal(lack, closes(verdict) ? "text" : undefined, verdict);
		}
		assert.equal(ownLacks(1, { verdict: "duplicate", evidence: "Same." }), "duplicate");
		assert.equal(ownLacks(1, { verdict: "duplicate", evidence: "Same.", duplicateOf: 1 }), "itself");
		assert.equal(ownLacks(1, { verdict: "duplicate", evidence: "Same.", duplicateOf: 2 }), undefined);
	});

	it("is kept trimmed, with another issue's number on a duplicate alone", () => {
		assert.deepEqual(ownOf({ verdict: "done", evidence: " Fixed. ", duplicateOf: 2 }), {
			verdict: "done",
			evidence: "Fixed.",
		});
	});

	it("starts from the evidence for a close, from the question for the others where there is one", () => {
		const shown = { evidence: "Two ways.", question: "Which?" };
		assert.equal(startingText("done", shown), "Two ways.");
		assert.equal(startingText("decision", shown), "Which?");
		assert.equal(startingText("ready", { evidence: "Two ways." }), "Two ways.");
		assert.equal(startingText("ready", undefined), "");
	});
});
