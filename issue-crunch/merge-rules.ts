// Whether a pull request may be merged, and what speaks against it all the same. Pure, and the one place that says so: the
// page offers by it, and the server decides by it twice, when a person presses and again just before it asks GitHub.
import type { Head, MergePress, Pull, Review } from "./contract.ts";
import { type At, isBlocking, isCurrent, isSameReview, shownReviewOf } from "./reviews.ts";

/**
 * What GitHub says of merging a pull request. `unknown`: it has not worked that out yet, as just after a push. `blocked`: a
 * rule of the branch. `behind`: the branch wants the newest base in it first. `unstable`: a check did not pass.
 */
export const MERGE_STATES = ["clean", "hooks", "unstable", "behind", "blocked", "dirty", "unknown"] as const;
export type MergeState = (typeof MERGE_STATES)[number];

/**
 * What keeps a pull request from being merged, whoever presses. `moved`, `base`: it is not what the person saw any more.
 * `running`, `checks`: a check still runs, or failed. `unclear`: nobody can tell.
 */
export const BARS = [
	"closed",
	"moved",
	"base",
	"draft",
	"held",
	"conflict",
	"unclear",
	"running",
	"checks",
	"frozen",
	"unknown",
	"blocked",
	"behind",
	"unstable",
] as const;
export type Bar = (typeof BARS)[number];

/** A pull request as GitHub has it, in one look or the next. */
export type Candidate = Pick<Pull, "draft" | "held" | "conflict" | "checks" | "base"> &
	Pick<Head, "head" | "merge" | "unclear"> & { readonly open: boolean; readonly skipped: readonly string[] };

const STATE_BAR: Readonly<Record<MergeState, Bar | undefined>> = {
	clean: undefined,
	hooks: undefined,
	dirty: "conflict",
	unknown: "unknown",
	blocked: "blocked",
	behind: "behind",
	unstable: "unstable",
};

/**
 * Why `pull` can't be merged as `seen`, the commit and base a person saw; `undefined`: it can. `frozen`: whether its base is.
 * The login may be let past a branch's rules, so what GitHub says of them counts here as well as when it refuses.
 */
export function mergeBar(pull: Candidate, seen: At, frozen: boolean): Bar | undefined {
	if (!pull.open) return "closed";
	if (pull.head !== seen.head) return "moved";
	if (pull.base !== seen.base) return "base";
	if (pull.draft) return "draft";
	if (pull.held) return "held";
	if (pull.conflict) return "conflict";
	if (pull.unclear) return "unclear";
	if (pull.checks === "running") return "running";
	if (pull.checks === "failed") return "checks";
	if (frozen) return "frozen";
	return STATE_BAR[pull.merge];
}

/**
 * What a person should know before they merge. `atWork`: the agent that wrote it is changing it. `unreviewed`; `outdated`: the
 * review is of an older commit, or for another branch; `blocking`: findings that block it are left; `noChecks`. `byHand`:
 * only in presses from before 0.6.2. What a reviewer suggests to try is shown, and speaks against nothing.
 */
export const AGAINST = ["atWork", "unreviewed", "outdated", "blocking", "noChecks", "byHand"] as const;
export type Against = (typeof AGAINST)[number];

/** What speaks against merging `pull`, with its `review` (`undefined`: none). `atWork`: whether its run is under way. */
export function speaksAgainst(
	pull: Pick<Candidate, "head" | "base" | "checks">,
	review: Pick<Review, "report"> | undefined,
	atWork: boolean,
): Against[] {
	const report = review?.report ?? null;
	const found: Readonly<Record<Against, boolean>> = {
		atWork,
		unreviewed: report === null,
		outdated: report !== null && !isCurrent({ report }, pull),
		blocking: isBlocking(report),
		noChecks: pull.checks === "none",
		byHand: false,
	};
	return AGAINST.filter((one) => found[one]);
}

/**
 * What a person who presses Merge on pull request `number` is shown, as the press carries it: the commit, the branch, all that
 * speaks against it, the checks that were skipped, and which review they read.
 */
export function pressOf(
	number: number,
	pull: Pick<Candidate, "head" | "base" | "checks" | "skipped">,
	review: Pick<Review, "report"> | undefined,
	atWork: boolean,
): MergePress {
	return {
		pull: number,
		head: pull.head,
		base: pull.base,
		against: speaksAgainst(pull, review, atWork),
		skipped: [...pull.skipped],
		review: shownReviewOf(review),
	};
}

/** Whether a press covers just what there is now, no more and no less. */
export function isSamePress(one: MergePress, other: MergePress): boolean {
	const same = (a: readonly string[], b: readonly string[]) =>
		a.length === b.length && a.every((it) => b.includes(it));
	return (
		one.pull === other.pull &&
		one.head === other.head &&
		one.base === other.base &&
		same(one.against, other.against) &&
		same(one.skipped, other.skipped) &&
		isSameReview(one.review, other.review)
	);
}

/** Why a press came to nothing: what barred it, something `changed` that the person did not see, or GitHub did not do it. */
export const MERGE_PROBLEMS = [
	...BARS,
	/** The person was shown another review, or something else spoke against it. */
	"changed",
	/** Whoever pressed may not merge any more. */
	"person",
	/** The press waited too long to still count. */
	"late",
	/** GitHub never answered, and the pull request is still open. */
	"noAnswer",
	/** GitHub refused, in words of its own. */
	"refused",
	/** GitHub could not be asked, or not by this login. */
	"denied",
	"missing",
	"login",
	"program",
	"limited",
	"failed",
] as const;
export type MergeProblem = (typeof MERGE_PROBLEMS)[number];

/**
 * A press on its way. `asked`: stored, and nothing sent. `sent`: GitHub was asked to merge, or is about to be, and it is not
 * known what came of it, so it is never asked again for this press. `done`, `refused`: over.
 */
export const MERGE_STAGES = ["asked", "sent", "done", "refused"] as const;
export type MergeStage = (typeof MERGE_STAGES)[number];

/** A press older than this is not carried out: after a long outage the person looks again. */
export const LATE_MS = 10 * 60_000;
