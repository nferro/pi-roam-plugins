// A board's knowledge as a test gives it, for what works from that alone.
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type {
	BoardNow,
	Head,
	Issue,
	Pull,
	Remains,
	Review,
	ReviewReport,
	Run,
	Snapshot,
	Triaged,
} from "../contract.ts";

export const REPO = "acme/app";
export const AT = Date.UTC(2026, 11, 30, 9, 30) as EpochMs;

/** A commit's whole name, made from a number. */
export const commit = (number: number) => number.toString(16).padStart(40, "a");
export const session = (name: string) => name as SessionId;

export const issue = (number: number, more: Partial<Issue> = {}): Issue => ({
	number,
	title: `Issue ${number}`,
	url: `https://github.com/${REPO}/issues/${number}`,
	labels: [],
	blockedBy: 0,
	...more,
});

export const pull = (number: number, more: Partial<Pull> = {}): Pull => ({
	number,
	title: `Pull ${number}`,
	url: `https://github.com/${REPO}/pull/${number}`,
	draft: false,
	held: false,
	base: "main",
	conflict: false,
	checks: "passed",
	issues: [],
	...more,
});

export const head = (number: number, more: Partial<Head> = {}): Head => ({
	pull: number,
	head: commit(number),
	merge: "clean",
	skipped: [],
	unclear: false,
	...more,
});

export const run = (issue: number, more: Partial<Run> = {}): Run => ({
	issue,
	stage: "working",
	since: AT,
	session: session(`s${issue}`),
	base: "main",
	branch: `crunch/${issue}`,
	worktree: `/wt/${issue}`,
	answered: false,
	halting: false,
	report: null,
	trouble: null,
	...more,
});

export const report = (number: number, more: Partial<ReviewReport> = {}): ReviewReport => ({
	head: commit(number),
	base: "main",
	session: session(`r${number}`),
	findings: [],
	checked: "The whole diff.",
	byHand: "",
	...more,
});

export const review = (number: number, more: Partial<Review> = {}): Review => ({
	pull: number,
	issue: 0,
	stage: "reviewed",
	since: AT,
	head: commit(number),
	base: "main",
	session: session(`r${number}`),
	trouble: null,
	report: report(number),
	answers: [],
	before: null,
	due: false,
	returned: "",
	...more,
});

export const triaged = (issue: number, more: Partial<Triaged> = {}): Triaged => ({
	issue,
	stage: "judged",
	first: null,
	second: null,
	trouble: "none",
	session: session(""),
	chosen: "first",
	problem: "none",
	own: null,
	...more,
});

export const left = (issue: number, more: Partial<Remains> = {}): Remains => ({
	issue,
	orphan: "",
	repo: REPO,
	worktree: `/wt/${issue}`,
	branch: `crunch/${issue}`,
	pull: 0,
	stage: "idle",
	why: [],
	checkedAt: AT,
	mayCheck: true,
	mayThrow: true,
	...more,
});

/** A board that knows `more`, and of GitHub `snapshot`. */
export const board = ({
	snapshot = {},
	...more
}: Partial<Omit<BoardNow, "snapshot">> & { snapshot?: Partial<Snapshot> }): BoardNow => ({
	repo: REPO,
	snapshot: { repo: REPO, defaultBranch: "main", issues: [], pulls: [], epics: [], landed: [], ...snapshot },
	freshness: { asked: AT, checked: AT, problem: "none" },
	triaged: [],
	frozen: false,
	runs: [],
	queue: { paused: 0, left: [] },
	heads: [],
	reviews: [],
	rounds: [],
	merges: [],
	remains: [],
	merged: [],
	...more,
});
