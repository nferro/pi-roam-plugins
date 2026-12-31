// The results copied from the board: every look of every issue that has a result, whole, and none still under way.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Judged, Snapshot, Triaged } from "../contract.ts";
import { resultsText } from "../results-text.ts";

const judged = (more: Partial<Judged>): Judged => ({
	verdict: "ready",
	evidence: "Settled.",
	confidence: "high",
	session: "s" as SessionId,
	...more,
});
const triaged = (issue: number, more: Partial<Triaged>): Triaged => ({
	issue,
	stage: "judged",
	first: null,
	second: null,
	trouble: "none",
	session: "" as SessionId,
	chosen: "first",
	problem: "none",
	own: null,
	...more,
});

it("copies both looks with their questions and a person's own verdict, says where no verdict came, and leaves out what is under way", () => {
	const issue = (number: number) => ({ number, title: `Issue ${number}`, url: "", labels: [], blockedBy: 0 });
	const snapshot = { issues: [1, 2, 3, 4].map(issue) } as unknown as Snapshot;
	const text = resultsText(snapshot, [
		triaged(1, {
			first: judged({ verdict: "duplicate", duplicateOf: 9, evidence: "Same as #9." }),
			second: judged({ verdict: "decision", confidence: "low", evidence: "Not the same.", question: "Which one?" }),
		}),
		triaged(2, { stage: "judging" }),
		triaged(3, { stage: "stalled", trouble: "stalled" }),
		triaged(4, {
			first: judged({ verdict: "done" }),
			trouble: "failed",
			chosen: "own",
			own: { verdict: "duplicate", evidence: "Same crash.", duplicateOf: 3 },
		}),
	]);
	assert.equal(
		text,
		[
			"#1 Issue 1",
			"- First look: duplicate of #9 (high). Same as #9.",
			"- Second look: decision (low). Not the same.",
			"  Question: Which one?",
			"",
			"#3 Issue 3",
			"- No verdict: stalled",
			"",
			"#4 Issue 4",
			"- First look: done (high). Settled.",
			"- Second look: failed",
			"- A person's verdict: duplicate of #3. Same crash.",
		].join("\n"),
	);
});
