// What the state of a working run's session leads to: waiting on, reminding it, telling it to go on, or giving up. Pure: the
// loop (`coding-loop.ts`) does what it says.
import type { Standing } from "./steps.ts";

/** What a run's session was told already (0: never), and what it reported that is still open. */
type Told = { readonly remindedAt: number; readonly retriedAt: number; readonly report: object | null };

/**
 * `remind`, `retry`: at most once each. `ask`: what it reported before a person talked to it is open again. `drop`: its issue
 * closed, and its agent rests.
 */
export type RunStep = "wait" | "ask" | "remind" | "retry" | "fail" | "stall" | "drop";

/**
 * What to do about a working run, with its `report` if one is still open, whose session has been `standing` for `forMs`. `retryMs`: how
 * long after a failure it is told to go on. A busy one is always left alone: a build may wait for hours.
 */
export function nextRunStep(
	{ remindedAt, retriedAt, report }: Told,
	standing: Standing,
	forMs: number,
	open: boolean,
	retryMs: number,
): RunStep {
	if (standing === "busy") return "wait";
	if (!open) return "drop";
	// However it came to rest: the person sees the question again, and nothing is lost.
	if (report !== null) return "ask";
	// A person stopped or archived it: reminding it would undo that.
	if (standing === "stopped" || standing === "gone") return "stall";
	if (standing === "failed") {
		if (retriedAt !== 0) return "fail";
		return forMs < retryMs ? "wait" : "retry";
	}
	return remindedAt === 0 ? "remind" : "stall";
}
