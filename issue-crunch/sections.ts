// What a board shows, worked out from a snapshot: which list each issue and pull request belongs in, and the same by epic.
// Pure: the page and the agents' tool both read a board through it, so they never disagree.
import type { Epic, Head, Issue, Landed, Merge, Pull, Review, Rounds, Run, Snapshot, Triaged } from "./contract.ts";
import { isFrozen } from "./freeze.ts";
import {
	type Counts,
	hasFailed,
	hasOpenFindings,
	isCurrent,
	isUnderWay as isReviewing,
	NO_ROUNDS,
	needsReview,
	runOfPull,
} from "./reviews.ts";
import { ACTIVE } from "./runs.ts";
import { type KeptAs, keptAs, LABEL } from "./verdicts.ts";

/** Where an issue without an open pull request stands. */
export type IssueStage = "landed" | "built" | "finished" | "blocked" | "ready" | "person" | "info" | "untriaged";

/** Where an issue that an agent builds stands, while that asks for something or goes on. */
export type BuildStage = "queued" | "preparing" | "working" | "waiting" | "runFailed" | "stalled";

/**
 * Where an open pull request stands. `frozen`: it could be merged, were its branch not frozen. `barred`: or did GitHub's
 * rules not forbid it. `unclear`: nobody here can tell what its checks came to, so a person looks. `merging`: a person pressed
 * Merge. `returned`: its agent works on it again. `reviewing`: a review is under way, or about to be. `reviewFailed`,
 * `findings`: a person's turn. `reviewed`: nothing was found that blocks it.
 */
export type PullStage =
	| "mergeable"
	| "frozen"
	| "conflict"
	| "failed"
	| "running"
	| "draft"
	| "held"
	| "barred"
	| "unclear"
	| "merging"
	| "returned"
	| "reviewing"
	| "reviewFailed"
	| "findings"
	| "reviewed";

/** What a board knows of its pull requests beside the snapshot. */
export type PullsKnown = {
	readonly heads: readonly Head[];
	readonly reviews: readonly Review[];
	readonly rounds: readonly Rounds[];
	readonly merges: readonly Merge[];
};

const NOTHING_KNOWN: PullsKnown = { heads: [], reviews: [], rounds: [], merges: [] };

/**
 * What an applied verdict left on the board. `as`: why the issue waits for a person; none for one that carries only a
 * person's note. `note`: what they are asked, or noted themselves (`""`: nothing).
 */
export type Kept = { readonly as?: KeptAs | undefined; readonly note: string };

/** The kept verdicts of a board, by issue. */
export type KeptOf = ReadonlyMap<number, Kept>;

const NOTHING_KEPT: KeptOf = new Map();

/** The verdicts a person applied that stay on the board, from its triage. */
export function keptOf(triaged: readonly Triaged[]): KeptOf {
	return new Map(
		triaged.flatMap(({ issue, stage, chosen, ...looks }) => {
			const found = looks[chosen];
			if (stage !== "applied" || found === null) return [];
			const as = keptAs(found.verdict);
			const note = ("question" in found ? found.question : undefined) || found.evidence;
			// An agent's evidence for what needs no person is done with; a person's note was written to stay.
			return as === undefined && (chosen !== "own" || note === "") ? [] : [[issue, { as, note }] as const];
		}),
	);
}

/**
 * One row of a board. `landed`: the merge an issue is waiting behind, for `landed` and `built`. `epic`: the issue as an
 * epic, once all its sub-issues are closed. `kept`: what triage left on it. `run`: an agent's work on it; on a pull request,
 * the run that opened it. `head`, `review`, `merge`: what is known of a pull request beside the snapshot, and
 * `rounds` of those of its issue. `frozen`: whether
 * its branch is.
 */
export type Row =
	| {
			readonly kind: "issue";
			readonly issue: Issue;
			readonly stage: IssueStage | BuildStage;
			readonly landed?: Landed;
			readonly epic?: Epic;
			readonly kept?: Kept;
			readonly run?: Run;
	  }
	| PullRow;

export type PullRow = {
	readonly kind: "pull";
	readonly pull: Pull;
	readonly stage: PullStage;
	readonly frozen: boolean;
	readonly run?: Run;
	readonly head?: Head;
	readonly review?: Review;
	readonly rounds: Counts;
	readonly merge?: Merge;
};

/** A board's lists, in the order it shows them. */
export const SECTIONS = [
	"needsYou",
	"working",
	"next",
	"ready",
	"built",
	"blocked",
	"landed",
	"held",
	"person",
	"info",
	"untriaged",
] as const;
export type SectionName = (typeof SECTIONS)[number];
export type Sections = Readonly<Record<SectionName, readonly Row[]>>;

/** An epic with its open rows; `epic` is none for the issues and pull requests that have none. */
export type EpicGroup = { readonly epic: Epic | undefined; readonly rows: readonly Row[] };

/** The list each stage belongs in. */
const SECTION_OF: Readonly<Record<IssueStage | BuildStage | PullStage, SectionName>> = {
	waiting: "needsYou",
	runFailed: "needsYou",
	stalled: "needsYou",
	preparing: "working",
	working: "working",
	queued: "next",
	mergeable: "needsYou",
	conflict: "needsYou",
	failed: "needsYou",
	running: "working",
	draft: "working",
	held: "held",
	frozen: "held",
	barred: "needsYou",
	unclear: "needsYou",
	merging: "working",
	returned: "working",
	reviewing: "working",
	reviewFailed: "needsYou",
	findings: "needsYou",
	reviewed: "needsYou",
	ready: "ready",
	built: "built",
	finished: "built",
	blocked: "blocked",
	landed: "landed",
	person: "person",
	info: "info",
	untriaged: "untriaged",
};

/**
 * Where pull request `pull` stands. Held wins over all: nobody should act on it yet. `frozen`: whether its branch is, which
 * comes last, as conflicts and failed checks can be fixed during a freeze.
 */
export function pullStage(pull: Pull, frozen = false): PullStage {
	if (pull.held) return "held";
	if (pull.draft) return "draft";
	if (pull.conflict) return "conflict";
	if (pull.checks === "failed") return "failed";
	if (pull.checks === "running") return "running";
	return frozen ? "frozen" : "mergeable";
}

/**
 * Where the pull request of `row` stands, with its review and a press to merge it. Those say more than what GitHub does,
 * but for a draft or one on hold; a freeze still comes last, as reviews and fixes go on meanwhile.
 */
function reviewedStage({
	pull,
	frozen,
	run,
	head,
	review,
	merge,
}: Omit<PullRow, "stage" | "kind" | "rounds">): PullStage {
	const stage = pullStage(pull, frozen);
	if (merge !== undefined && merge.stage !== "refused") return "merging";
	if (stage === "held" || stage === "draft") return stage;
	if (review !== undefined && review.returned !== "" && run !== undefined && ACTIVE.has(run.stage)) return "returned";
	if (review !== undefined && isReviewing(review)) return "reviewing";
	if (stage === "running" && head?.unclear === true) return "unclear";
	if (stage === "conflict" || stage === "failed" || stage === "running" || head === undefined) return stage;
	const at = { head: head.head, base: pull.base };
	if (hasOpenFindings(review, at)) return "findings";
	if (review !== undefined && hasFailed(review, at)) return "reviewFailed";
	// One that a person took from the queue on its way back is theirs: nothing starts for it.
	const theirs = review !== undefined && review.returned !== "";
	if (run?.stage === "pr" && !theirs && needsReview(review, at)) return "reviewing";
	if (frozen) return "frozen";
	if (head.merge === "blocked" || head.merge === "behind" || head.merge === "unstable") return "barred";
	return review !== undefined && isCurrent(review, at) ? "reviewed" : "mergeable";
}

/**
 * Where issue `issue` stands: work already merged first, so a stale label never offers it again. `epic`: the issue as an
 * epic whose sub-issues are all closed; a triage label says more than that, as it may have work of its own left.
 * `kept`: a verdict that waits for a person, which says more than the labels do.
 */
export function issueStage(issue: Issue, landed?: Landed, epic?: Epic, kept?: Kept): IssueStage {
	if (landed !== undefined) return landed.inDefault ? "built" : "landed";
	if (issue.blockedBy > 0) return "blocked";
	if (kept?.as !== undefined) return "person";
	if (issue.labels.includes(LABEL.info)) return "info";
	if (issue.labels.includes(LABEL.person)) return "person";
	if (issue.labels.includes(LABEL.ready)) return "ready";
	return epic === undefined ? "untriaged" : "finished";
}

/** Whether `epic` still has open sub-issues: it is a heading over them then, no row of its own. */
function underWay({ closed, total }: Epic): boolean {
	return closed < total;
}

/** The stage of each run that is a row of its own. One with a pull request or that a person ended leaves its issue's as it is. */
const BUILD_STAGE: Readonly<Record<Run["stage"], BuildStage | undefined>> = {
	queued: "queued",
	preparing: "preparing",
	working: "working",
	waiting: "waiting",
	failed: "runFailed",
	stalled: "stalled",
	pr: undefined,
	stopped: undefined,
};

const BUILD_STAGES: ReadonlySet<Row["stage"] | undefined> = new Set(Object.values(BUILD_STAGE));

/** Whether a row at `stage` is about an agent's work, which its issue's own stage makes way for. */
export function isBuild(stage: Row["stage"]): boolean {
	return BUILD_STAGES.has(stage);
}

/** An issue GitHub no longer lists as open, while an agent still works on it. */
const closedIssue = (repo: string, number: number): Issue => ({
	number,
	title: "",
	url: `https://github.com/${repo}/issues/${number}`,
	labels: [],
	blockedBy: 0,
});

/**
 * Every row of a board: the issues agents are at in the order of `runs`, its open pull requests, then the open issues none of
 * these is about, but for epics under way. `frozen`: whether the default branch is. `known`: more about the pull requests.
 */
export function rowsOf(
	snapshot: Snapshot,
	kept: KeptOf = NOTHING_KEPT,
	frozen = false,
	runs: readonly Run[] = [],
	known: PullsKnown = NOTHING_KNOWN,
): Row[] {
	const { repo, defaultBranch, issues, pulls, epics, landed } = snapshot;
	const issueOf = new Map(issues.map((issue) => [issue.number, issue]));
	const runOf = new Map(runs.map((run) => [run.issue, run]));
	const builds = runs.flatMap((run): Row[] => {
		const stage = BUILD_STAGE[run.stage];
		if (stage === undefined) return [];
		return [{ kind: "issue", issue: issueOf.get(run.issue) ?? closedIssue(repo, run.issue), stage, run }];
	});
	const headOf = new Map(known.heads.map((head) => [head.pull, head]));
	const reviewOf = new Map(known.reviews.map((review) => [review.pull, review]));
	const mergeOf = new Map(known.merges.map((merge) => [merge.pull, merge]));
	const epicOf = new Map(epics.map((epic) => [epic.number, epic]));
	const withPull = new Set(pulls.flatMap((pull) => pull.issues));
	const landedOf = new Map(landed.map((one) => [one.issue, one]));
	// A run whose issue is closed is over, though what it left on its machine is still known.
	const going = runs.filter(({ issue, stage }) => stage !== "stopped" || issueOf.has(issue));
	return [
		...builds,
		...pulls.map((pull): Row => {
			const { number } = pull;
			const [head, review, merge] = [headOf.get(number), reviewOf.get(number), mergeOf.get(number)];
			const run = runOfPull(number, review, going);
			const row = {
				pull,
				frozen: isFrozen(pull.base, defaultBranch, frozen),
				rounds: known.rounds.find(({ issue }) => issue === run?.issue) ?? NO_ROUNDS,
				...(run === undefined ? {} : { run }),
				...(head === undefined ? {} : { head }),
				...(review === undefined ? {} : { review }),
				...(merge === undefined ? {} : { merge }),
			};
			return { kind: "pull", stage: reviewedStage(row), ...row };
		}),
		...issues.flatMap((issue): Row[] => {
			const run = runOf.get(issue.number);
			if (run !== undefined && BUILD_STAGE[run.stage] !== undefined) return [];
			const epic = epicOf.get(issue.number);
			if (withPull.has(issue.number) || (epic !== undefined && underWay(epic))) return [];
			const merge = landedOf.get(issue.number);
			const left = kept.get(issue.number);
			return [
				{
					kind: "issue",
					issue,
					stage: issueStage(issue, merge, epic, left),
					...(merge === undefined ? {} : { landed: merge }),
					...(epic === undefined ? {} : { epic }),
					...(left === undefined ? {} : { kept: left }),
					...(run === undefined ? {} : { run }),
				},
			];
		}),
	];
}

/** A board's rows by list. */
export function sectionsOf(
	snapshot: Snapshot,
	kept: KeptOf = NOTHING_KEPT,
	frozen = false,
	runs: readonly Run[] = [],
	known: PullsKnown = NOTHING_KNOWN,
): Sections {
	const sections = Object.fromEntries(SECTIONS.map((name) => [name, [] as Row[]])) as Record<SectionName, Row[]>;
	for (const row of rowsOf(snapshot, kept, frozen, runs, known)) sections[SECTION_OF[row.stage]].push(row);
	return sections;
}

/** A board's rows by epic, each epic's rows in the lists' order; the epics with open rows first come first, no epic last. */
export function groupsOf(
	snapshot: Snapshot,
	kept: KeptOf = NOTHING_KEPT,
	frozen = false,
	runs: readonly Run[] = [],
	known: PullsKnown = NOTHING_KNOWN,
): EpicGroup[] {
	const parentOf = new Map(snapshot.issues.map(({ number, parent }) => [number, parent]));
	const epics = new Map(snapshot.epics.map((epic) => [epic.number, epic]));
	const rank = (row: Row) => SECTIONS.indexOf(SECTION_OF[row.stage]);
	const rows = new Map<number | undefined, Row[]>();
	for (const row of rowsOf(snapshot, kept, frozen, runs, known).sort((a, b) => rank(a) - rank(b))) {
		const parent =
			row.kind === "issue"
				? row.issue.parent
				: row.pull.issues.map((issue) => parentOf.get(issue)).find((found) => found !== undefined);
		const key = parent !== undefined && epics.has(parent) ? parent : undefined;
		rows.set(key, [...(rows.get(key) ?? []), row]);
	}
	const grouped = snapshot.epics
		.filter((epic) => (epic.open && underWay(epic)) || rows.has(epic.number))
		.map((epic): EpicGroup => ({ epic, rows: rows.get(epic.number) ?? [] }));
	const loose = rows.get(undefined);
	return loose === undefined ? grouped : [...grouped, { epic: undefined, rows: loose }];
}
