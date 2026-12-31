// What a triage session's state leads to: waiting on, reminding it, giving its issues to another session, or giving up.
// Pure: the loop (`triage-loop.ts`) does what it says.

/** Without a verdict for this long, a session is silent however busy it looks. */
export const SILENT_MS = 20 * 60_000;

/** How long a session that reported everything may still write its last words before it is archived. */
const LAST_WORDS_MS = 2 * 60_000;

/**
 * How a session stands: `busy`, `idle` (its run ended), `failed` (its run failed), `stopped` (a person stopped it),
 * `gone` (archived or removed by someone).
 */
export type Standing = "busy" | "idle" | "failed" | "stopped" | "gone";

/**
 * A batch's session: how many of its issues have no verdict yet, whether this is its issues' first session (1) or the
 * one after a failure (2), when it was last heard of (its brief, a verdict, a reminder) and reminded (0: never).
 */
export type Progress = {
	readonly unreported: number;
	readonly attempt: number;
	readonly heardAt: number;
	readonly remindedAt: number;
};

/** `finish`: all reported. `retry`: its other issues go to another session. `fail`, `stall`: they are marked so. */
export type Step = "wait" | "finish" | "remind" | "retry" | "fail" | "stall";

/** What to do about a session that is `standing`, at `now`. */
export function nextStep(
	{ unreported, attempt, heardAt, remindedAt }: Progress,
	standing: Standing,
	now: number,
): Step {
	const quiet = now - heardAt;
	if (unreported === 0) return standing === "busy" && quiet < LAST_WORDS_MS ? "wait" : "finish";
	if (standing === "failed") return attempt === 1 ? "retry" : "fail";
	// A person stopped or archived it: reminding it would undo that.
	if (standing === "stopped" || standing === "gone") return "stall";
	if (standing === "busy" && quiet < SILENT_MS) return "wait";
	return remindedAt === 0 ? "remind" : "stall";
}
