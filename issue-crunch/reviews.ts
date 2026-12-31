// The life of a pull request's review as a state machine, and the rules around it: when it is due, when what it found goes
// back to the agent that wrote the pull request, and when that is a person's turn. Pure: the store (`review-store.ts`) writes
// what these answer, in the transaction that read the row, and the page asks the same rules what to offer.
import type { EpochMs, PersonId, SessionId } from "@earendil-works/pi-roam/v1";
import type {
	Answer,
	Answered,
	CodeReport,
	Head,
	Pull,
	Review,
	ReviewReport,
	ReviewTrouble,
	Rounds,
	ShownReview,
} from "./contract.ts";
import { ACTIVE, holdsAnswer, RETURNABLE, type Stage } from "./runs.ts";

/**
 * `none`: nobody looked at it yet, but something of it is kept. `queued` for a free slot; `reviewing`; `reviewed`: a report
 * was taken; `failed`: none came, and it is tried again only when a person says so or the pull request changes.
 */
export const REVIEW_STAGES = ["none", "queued", "reviewing", "reviewed", "failed"] as const;
export type ReviewStage = (typeof REVIEW_STAGES)[number];

/** What a pull request went back to its agent for: what a review found, a check that `failed`, or a `conflict`. */
export const RETURNS = ["findings", "failed", "conflict"] as const;
export type Return = (typeof RETURNS)[number];

/** The steps that can fail a review. `queuer`: whoever it runs for. `silent`: its session stopped and said nothing. */
export const REVIEW_TROUBLES = [
	"project",
	"place",
	"queuer",
	"setter",
	"machine",
	"clone",
	"fetch",
	"base",
	"head",
	"model",
	"session",
	"agent",
	"silent",
] as const;

/** The most reviews under way at once on the whole Pi, apart from the agents that build. */
export const REVIEWS_AT_ONCE = 2;

/** How often findings, and how often failed checks and conflicts, go back by themselves before a person is asked. */
export const RETURNS_MAX = 2;

/** How often the pull requests of an issue went back by themselves since a person last sent one. */
export type Counts = Pick<Rounds, "findingsBack" | "fixesBack">;

/** An issue none of whose pull requests went back, or a person who starts the count again. */
export const NO_ROUNDS: Counts = { findingsBack: 0, fixesBack: 0 };

/** The rounds after another way back for `why` by itself. */
export function countReturn({ findingsBack, fixesBack }: Counts, why: Return): Counts {
	return why === "findings"
		? { findingsBack: findingsBack + 1, fixesBack }
		: { findingsBack, fixesBack: fixesBack + 1 };
}

/** What a finding is: `blocking` keeps the pull request from being merged, a `remark` is only worth saying. */
export const FINDING_KINDS = ["blocking", "remark"] as const;

/** What an agent said of its pull request when it reported it, kept while it works on it again. */
export type Claims = { readonly checked: string; readonly toCheck: string };

/**
 * A pull request's review. `by`: the person it runs for. `issue`: whose run opened the pull request (0: nobody's here).
 * `turn` names one start, so what an older one still does is ignored. `head`, `base`: the commit and the branch it looks at,
 * or last did. `session`: its newest. `winding`: that is done, and still has to be put away. `report`: the newest one taken.
 * `answers`: what the pull request's agent said of what it went back for, those to findings being about `report`. `before`:
 * the report before that, with what its agent answered to it (`null`: nothing). `due`: it answered findings, so it is looked
 * at again even if nothing was pushed, until a report is taken. `returned`: what it went back for and has not come back from
 * (`""`: nothing). `over`: its board let go of it, so its session is stopped, and it goes.
 */
export type ReviewState = {
	readonly stage: ReviewStage;
	readonly since: EpochMs;
	readonly by: PersonId;
	readonly issue: number;
	readonly turn: string;
	readonly attempt: number;
	readonly head: string;
	readonly base: string;
	readonly session: SessionId;
	readonly briefedAt: EpochMs;
	readonly heardAt: EpochMs;
	readonly remindedAt: EpochMs;
	readonly winding: boolean;
	readonly trouble: ReviewTrouble | null;
	readonly report: ReviewReport | null;
	readonly claims: Claims;
	readonly answers: Answer[];
	readonly before: Answered | null;
	readonly due: boolean;
	readonly returned: Return | "";
	readonly over: boolean;
};

/** The commit a pull request is at, and the branch it goes into. */
export type At = { readonly head: string; readonly base: string };

export type ReviewEvent =
	/** A review is due, or a person wants one. */
	| { readonly kind: "ask"; readonly by: PersonId; readonly issue: number; readonly at: At }
	/** A slot is free. */
	| { readonly kind: "begin"; readonly turn: string; readonly at: At }
	| { readonly kind: "opened"; readonly turn: string; readonly session: SessionId }
	| { readonly kind: "briefed"; readonly turn: string }
	| { readonly kind: "reminded"; readonly turn: string }
	/** Its session failed, and was stopped: another one tries. */
	| { readonly kind: "retry"; readonly turn: string; readonly next: string }
	/** No report will come, and its session, if it had one, was stopped. */
	| { readonly kind: "failed"; readonly turn: string; readonly trouble: ReviewTrouble }
	/** The pull request moved on while `session` looked at it. */
	| { readonly kind: "moved"; readonly session: SessionId; readonly head: string }
	/** It goes into another branch now, which makes it another change: another session looks at that from the start. */
	| { readonly kind: "retargeted"; readonly session: SessionId; readonly at: At }
	| { readonly kind: "report"; readonly session: SessionId; readonly report: ReviewReport }
	/** The session of a review that is over was put away. */
	| { readonly kind: "wound"; readonly turn: string }
	/** The pull request goes back to its agent. */
	| {
			readonly kind: "return";
			readonly why: Return;
			readonly issue: number;
			readonly by: PersonId;
			readonly claims: Claims;
	  }
	/** Its agent reported it again. */
	| { readonly kind: "answered"; readonly answer: string };

const NEVER = 0 as EpochMs;
const NO_SESSION = "" as SessionId;

/** A pull request nobody looked at. */
const NEW = {
	stage: "none",
	since: NEVER,
	issue: 0,
	turn: "",
	attempt: 1,
	head: "",
	base: "",
	session: NO_SESSION,
	briefedAt: NEVER,
	heardAt: NEVER,
	remindedAt: NEVER,
	winding: false,
	trouble: null,
	report: null,
	claims: { checked: "", toCheck: "" },
	answers: [] as Answer[],
	before: null,
	due: false,
	returned: "",
	over: false,
} as const;

/** A session that was not made yet. */
const UNMADE = { session: NO_SESSION, briefedAt: NEVER, heardAt: NEVER, remindedAt: NEVER } as const;

/** What `event` makes of `review` (`undefined`: the pull request has none) at `now`; `undefined`: it changes nothing. */
export function advanceReview(
	review: ReviewState | undefined,
	event: ReviewEvent,
	now: EpochMs,
): ReviewState | undefined {
	if (review?.over === true) return undefined;
	if (event.kind === "ask") {
		if (review !== undefined && isUnderWay(review)) return undefined;
		const { by, issue, at } = event;
		// What it found before stays: this one checks it.
		const asked = { ...at, by, issue, stage: "queued", since: now, trouble: null, returned: "" } as const;
		return { ...(review ?? NEW), ...asked };
	}
	if (event.kind === "return") {
		if (review !== undefined && isUnderWay(review)) return undefined;
		const { why, issue, by, claims } = event;
		const old = review ?? { ...NEW, by };
		return { ...old, issue, claims, returned: why, due: old.due && why !== "findings" };
	}
	if (review === undefined) return undefined;
	const { stage } = review;
	const mine = "turn" in event && event.turn === review.turn;
	const reviewing = stage === "reviewing";
	switch (event.kind) {
		case "begin":
			if (stage !== "queued" || review.winding) return undefined;
			return { ...review, ...event.at, ...UNMADE, stage: "reviewing", since: now, turn: event.turn, attempt: 1 };
		case "opened":
			return mine && reviewing && review.session === "" ? { ...review, session: event.session } : undefined;
		case "briefed":
			return mine && reviewing && review.session !== "" ? { ...review, briefedAt: now, heardAt: now } : undefined;
		case "reminded":
			return mine && reviewing ? { ...review, remindedAt: now, heardAt: now } : undefined;
		case "retry":
			if (!mine || !reviewing || review.attempt > 1) return undefined;
			return { ...review, ...UNMADE, turn: event.next, attempt: 2 };
		case "failed":
			return mine && reviewing ? { ...review, stage: "failed", since: now, trouble: event.trouble } : undefined;
		case "moved":
			// It has more to look at: its time starts anew.
			if (!mayReview(review, event.session)) return undefined;
			return { ...review, head: event.head, heardAt: now, remindedAt: NEVER };
		case "retargeted":
			if (!mayReview(review, event.session)) return undefined;
			return { ...review, ...event.at, stage: "queued", since: now, heardAt: now, winding: true };
		case "report": {
			if (!mayReview(review, event.session)) return undefined;
			const { report } = event;
			const { head, base } = report;
			const taken = {
				stage: "reviewed",
				since: now,
				heardAt: now,
				winding: true,
				trouble: null,
				due: false,
			} as const;
			const answer = review.answers.flatMap(({ to, text }) => (to === "findings" ? text : [])).join("\n\n");
			const before = review.report === null || answer === "" ? null : { report: review.report, answer };
			const answers = review.answers.filter(({ to }) => to !== "findings");
			return { ...review, head, base, report, before, answers, ...taken };
		}
		case "wound":
			return mine && review.winding ? { ...review, winding: false } : undefined;
		case "answered": {
			// Said again without having been asked anything: nothing is due for it.
			const { returned, due } = review;
			if (returned === "") return undefined;
			// No reviewer read what it said before: that stays with it.
			const unread = due ? review.answers : [];
			const answers = event.answer === "" ? unread : [...unread, { to: returned, text: event.answer }];
			return { ...review, returned: "", due: due || returned === "findings", answers };
		}
	}
}

/** Whether a review waits for its slot or is being made. */
export function isUnderWay({ stage }: Pick<ReviewState, "stage">): boolean {
	return stage === "queued" || stage === "reviewing";
}

/** Whether it takes one of the slots: also while its session is still to be put away, or stopped. */
export function isInSlot({ stage, winding }: Pick<ReviewState, "stage" | "winding">): boolean {
	return stage === "reviewing" || winding;
}

/** Whether session `by` may report this review: it is the one that makes it. */
export function mayReview({ stage, session }: Pick<ReviewState, "stage" | "session">, by: SessionId): boolean {
	return by !== "" && session === by && stage === "reviewing";
}

/** A pull request as these rules see it, at one look at GitHub. */
export type Facts = Pick<Pull, "draft" | "conflict" | "checks" | "base"> & Pick<Head, "head" | "merge">;

/** What the page and the server both know of a review. */
type Shown = Pick<ReviewState, "stage" | "head" | "base" | "report" | "due" | "returned">;

/** Whether the newest report is about what the pull request is now: this very commit, going into this branch. */
export function isCurrent({ report }: Pick<ReviewState, "report">, { head, base }: At): boolean {
	return report !== null && report.head === head && report.base === base;
}

/**
 * Whether what is due for a pull request with `review`, which goes into `base`, is only to check what became of its findings.
 * Into another branch it is another change, which nobody looked at as a whole.
 */
export function isRecheck({ report }: Pick<ReviewState, "report">, base: string): boolean {
	return report !== null && report.base === base;
}

/** Which report a person reads on a pull request with `review`. */
export function shownReviewOf(review: Pick<ReviewState, "report"> | undefined): ShownReview | null {
	const report = review?.report ?? null;
	return report === null ? null : { session: report.session, head: report.head, base: report.base };
}

/** Whether two people read the same report: a session makes one alone, for one commit and branch. */
export function isSameReview(one: ShownReview | null, other: ShownReview | null): boolean {
	if (one === null || other === null) return one === other;
	return one.session === other.session && one.head === other.head && one.base === other.base;
}

/** Whether something in `report` keeps its pull request from being merged. */
export function isBlocking(report: Pick<ReviewReport, "findings"> | null): boolean {
	return report?.findings.some(({ kind }) => kind === "blocking") === true;
}

/** Whether findings are open that keep the pull request, as it is now, from being merged, and that its agent did not answer. */
export function hasOpenFindings(review: Shown | undefined, at: At): boolean {
	return review !== undefined && !review.due && isCurrent(review, at) && isBlocking(review.report);
}

/** What `facts` and `review` have for the pull request's agent, the first thing first; `undefined`: nothing. */
export function reasonToReturn(review: Shown | undefined, facts: Facts): Return | undefined {
	if (hasOpenFindings(review, facts)) return "findings";
	if (facts.conflict) return "conflict";
	return facts.checks === "failed" ? "failed" : undefined;
}

/** Whether what a pull request has to go back for does so by itself, or did so often enough that a person decides. */
function goesByItself({ findingsBack, fixesBack }: Counts, why: Return): boolean {
	return (why === "findings" ? findingsBack : fixesBack) < RETURNS_MAX;
}

/**
 * Whether a run's pull request still needs a look at what it is now: it never had one, it changed since, or its agent
 * answered. One whose review failed on this very commit waits for a person.
 */
export function needsReview(review: Shown | undefined, at: At): boolean {
	if (review === undefined) return true;
	return !hasFailed(review, at) && (review.due || !isCurrent(review, at));
}

/** Whether the review of a pull request, just as it is now, failed. */
export function hasFailed({ stage, head, base }: Pick<Shown, "stage" | "head" | "base">, at: At): boolean {
	return stage === "failed" && head === at.head && base === at.base;
}

/**
 * What is due for a pull request whose run is at `pr`, after the `rounds` of its issue: a review, a way back to its agent, or
 * nothing (`wait`). `reportedAt`:
 * when the agent reported it. `lookedAt`: when the look at GitHub that found `facts` began: an older one shows what was
 * before. `quietMs`: how long after the report GitHub may still have no check to show that is about to run.
 */
export function nextMove(
	review: ReviewState | undefined,
	facts: Facts,
	rounds: Counts,
	{
		reportedAt,
		lookedAt,
		quietMs,
	}: { readonly reportedAt: number; readonly lookedAt: number; readonly quietMs: number },
): "wait" | "review" | Return {
	// One in the very millisecond counts: what was reported was pushed before that.
	if (review?.over === true || lookedAt < Math.max(reportedAt, review?.since ?? 0) || facts.draft) return "wait";
	// Back at `pr` without a new report: a person took it from the queue, so it is theirs.
	if (review !== undefined && (isUnderWay(review) || review.returned !== "")) return "wait";
	const why = reasonToReturn(review, facts);
	if (why !== undefined) return goesByItself(rounds, why) ? why : "wait";
	if (facts.merge === "unknown" || facts.checks === "running") return "wait";
	if (facts.checks === "none" && lookedAt - reportedAt < quietMs) return "wait";
	return needsReview(review, facts) ? "review" : "wait";
}

/**
 * Whether it is a person's turn to send a pull request back to its agent, whose run is `run` (`undefined`: there is none),
 * after the `rounds` of its issue: it went back by itself as often as it may, or it was on its way and its run ended. Not
 * while a person's answer still has to reach that agent: "Queue again" delivers it.
 */
export function waitsForPerson(
	review: Shown | undefined,
	facts: Facts,
	rounds: Counts,
	run: { readonly stage: Stage; readonly report: Pick<CodeReport, "outcome"> | null } | undefined,
): boolean {
	if (run === undefined || !RETURNABLE.has(run.stage) || holdsAnswer(run) || facts.draft) return false;
	if (review !== undefined && isUnderWay(review)) return false;
	if (review !== undefined && review.returned !== "") return true;
	const why = reasonToReturn(review, facts);
	return why !== undefined && (run.stage !== "pr" || !goesByItself(rounds, why));
}

/**
 * Whether a person may send a pull request back to its agent with a note of their own, though there is nothing else to send it
 * back for: its run is at `pr`, and nobody reviews it.
 */
export function mayNote(
	review: Shown | undefined,
	facts: Facts,
	run: { readonly stage: Stage; readonly report: Pick<CodeReport, "outcome"> | null } | undefined,
): boolean {
	if (run?.stage !== "pr" || holdsAnswer(run) || facts.draft) return false;
	if (review !== undefined && (isUnderWay(review) || review.returned !== "")) return false;
	return reasonToReturn(review, facts) === undefined;
}

/**
 * Whether a person may ask for a review: of an open pull request that is no draft, that nobody reviews or works on (`stage`:
 * where its run is), and whose newest review is not about it as it is now.
 */
export function mayAsk(
	review: Shown | undefined,
	facts: Pick<Facts, "draft" | "head" | "base">,
	stage: Stage | undefined,
): boolean {
	if (facts.draft || (stage !== undefined && ACTIVE.has(stage))) return false;
	if (review === undefined) return true;
	return !isUnderWay(review) && (review.stage === "failed" || review.due || !isCurrent(review, facts));
}

/** Which of `runs` pull request `pull` is of: the one that reported it, or that is at work on it again (`review` knows). */
export function runOfPull<
	R extends { readonly issue: number; readonly report: { readonly pull?: number | undefined } | null },
>(pull: number, review: Pick<Review, "issue"> | undefined, runs: readonly R[]): R | undefined {
	return runs.find(({ issue, report }) =>
		report?.pull === undefined ? issue === review?.issue : report.pull === pull,
	);
}

/** What a report lacks, in words for the reviewer; `undefined`: nothing. */
export function reviewLacks({ findings, checked }: Pick<ReviewReport, "findings" | "checked">): string | undefined {
	if (checked.trim() === "") return "`checked` is empty: say what you looked at, and how sure you are";
	const at = findings.findIndex(({ wrong, shown }) => wrong.trim() === "" || shown.trim() === "");
	return at < 0 ? undefined : `finding ${at + 1} needs \`wrong\` (what goes wrong) and \`shown\` (how that was shown)`;
}
