// Which of the page's words say where a row stands: its review, its place in the queue, why a person has to send it back, and
// what came of a press on Merge. Pure: the page shows them, and the agents' tool that explains a row answers the same ones.
import { type MergeProblem, mergeBar } from "./merge-rules.ts";
import { type Facts, isCurrent, isRecheck, type Return, waitsForPerson } from "./reviews.ts";
import { ACTIVE, isReturn } from "./runs.ts";
import type { PullRow, Row } from "./sections.ts";

/** What the rules on reviews and merging ask of the pull request of `row`; `undefined`: GitHub was not read for it yet. */
export function factsOfRow({ pull, head }: Pick<PullRow, "pull" | "head">): Facts | undefined {
	return head === undefined ? undefined : { ...pull, ...head };
}

/** How far the review of a pull request is. `failed`: it has none, and why is in its trouble. */
export type ReviewLine =
	| `review_returned_${Return}`
	| "review_queued"
	| "review_rechecking"
	| "review_reviewing"
	| "failed"
	| "review_answered"
	| "review_outdated"
	| "review_waiting";

/** The one line that says how far the review of `row` is; `undefined`: there is nothing to say. */
export function reviewLineOf({ pull, head, review, run, stage }: PullRow): ReviewLine | undefined {
	if (review !== undefined && review.returned !== "" && run !== undefined && ACTIVE.has(run.stage)) {
		return `review_returned_${review.returned}`;
	}
	if (review?.stage === "queued") return "review_queued";
	if (review?.stage === "reviewing") return isRecheck(review, review.base) ? "review_rechecking" : "review_reviewing";
	if (review?.stage === "failed" && review.trouble !== null) return "failed";
	if (review?.due === true) return "review_answered";
	if (review?.report != null && head !== undefined && !isCurrent(review, { head: head.head, base: pull.base })) {
		return "review_outdated";
	}
	return stage === "reviewing" ? "review_waiting" : undefined;
}

/** Why it is a person's turn to send the pull request of `row` back to its agent; `undefined`: it isn't. */
export function sendBackLineOf(row: PullRow): "sendBack_ended" | "sendBack_often" | undefined {
	const { review, rounds, run, stage } = row;
	const facts = factsOfRow(row);
	// Nothing more is started on one that is being merged.
	if (facts === undefined || stage === "merging" || !waitsForPerson(review, facts, rounds, run)) return undefined;
	const ended = run?.stage !== "pr" || (review !== undefined && review.returned !== "");
	return ended ? "sendBack_ended" : "sendBack_often";
}

/** What a queued run goes on with; `undefined`: it starts from the beginning. */
export function queuedLineOf({
	answered,
	report,
}: Pick<NonNullable<Row["run"]>, "answered" | "report">): "run_queuedReturn" | "run_queuedAnswer" | undefined {
	if (!answered) return undefined;
	return isReturn({ report }) ? "run_queuedReturn" : "run_queuedAnswer";
}

/** Why the last press on Merge came to nothing, while the pull request is still what was pressed on. */
export function pressProblemOf({ pull, head, merge }: PullRow): MergeProblem | undefined {
	if (merge === undefined || merge.stage !== "refused") return undefined;
	// What was refused for another commit or branch says nothing about this one.
	if (merge.head !== head?.head || merge.base !== pull.base || merge.problem === "none") return undefined;
	return merge.problem;
}

/** What keeps the pull request of `row` from being merged as it is now, whoever presses; `undefined`: nothing, or it is not known. */
export function mergeBarOf({ pull, head, frozen }: PullRow) {
	if (head === undefined) return undefined;
	const now = { ...pull, ...head, open: true };
	return mergeBar(now, now, frozen);
}
