// Whether an issue may be built, by what GitHub says of it: asked when a person queues it, and again just before it starts.
// Pure.
import { baseOf, isPlainBranch } from "./branches.ts";
import type { Snapshot } from "./contract.ts";
import type { LeftWhy } from "./runs.ts";
import { type KeptOf, rowsOf } from "./sections.ts";

/** Why issue `issue` can't be built now; `undefined`: it can. The board's own stages decide, so it never offers another. */
export function notStartable(snapshot: Snapshot, kept: KeptOf, issue: number): LeftWhy | undefined {
	if (!isOpen(snapshot, issue)) return "closed";
	if (snapshot.pulls.some(({ issues }) => issues.includes(issue))) return "pull";
	const row = rowsOf(snapshot, kept).find((one) => one.kind === "issue" && one.issue.number === issue);
	if (row === undefined) return "notReady";
	if (row.stage === "blocked") return "blocked";
	if (row.stage === "landed" || row.stage === "built") return "merged";
	if (row.stage !== "ready") return "notReady";
	return isPlainBranch(baseOf(snapshot, issue)) ? undefined : "base";
}

/** Whether `issue` is among the open issues of `snapshot`. */
export function isOpen({ issues }: Snapshot, issue: number): boolean {
	return issues.some(({ number }) => number === issue);
}
