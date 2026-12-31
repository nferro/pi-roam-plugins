// A board's page over pull requests as a test gives them, and the calls it makes: what the page tests of reviews and merging
// draw. The hold itself is Pi's, and the real server's tests hold real ones.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { BoardScreen } from "../board-view.tsx";
import type { Head, Merge, Pull, Review, ReviewFinding, ReviewReport, Run, Snapshot, Workplace } from "../contract.ts";

type Props = Parameters<typeof BoardScreen>[0];
export type Call = readonly [method: string, args: unknown];

/** A commit's whole name, made from a number. */
export const commit = (number: number) => number.toString(16).padStart(40, "a");

export const blocking: ReviewFinding = {
	kind: "blocking",
	file: "src/parse/lines.ts",
	line: 42,
	wrong: "An empty file throws, so opening a new note fails.",
	shown: "readLines('') returns [], and lines[0].length is read without a check",
};
export const remark: ReviewFinding = {
	kind: "remark",
	file: "src/parse/lines.ts",
	line: 7,
	wrong: "The name says bytes, but it counts characters.",
	shown: "Read the function",
};

export const report = (findings: readonly ReviewFinding[] = [], more: Partial<ReviewReport> = {}): ReviewReport => ({
	head: commit(1),
	base: "main",
	findings: [...findings],
	checked: "The issue, the whole diff and the callers of readLines. Quite sure. I did not look at the iOS part.",
	byHand: "",
	session: "r1" as SessionId,
	...more,
});

export type PullGiven = {
	readonly pull?: Partial<Pull>;
	/** `null`: the board has not seen its commit yet. */
	readonly head?: Partial<Head> | null;
	readonly review?: Partial<Review>;
	readonly merge?: Partial<Merge>;
	readonly run?: Partial<Run>;
	/** How often it went back by itself, for each reason. */
	readonly back?: number;
};

/** The ticks a person has; all when left out, but for triage's. */
export type May = { readonly code?: boolean; readonly merge?: boolean; readonly triage?: boolean };

const WORKPLACE: Workplace = {
	machine: "mac" as MachineId,
	repository: "/app",
	worktrees: "/wt",
	atOnce: 1,
	setup: "",
	checks: "",
	notes: "",
	model: null,
};

/** The board with the pull requests `given`, by number, each for the issue ten below it. */
export function pullsPage(
	given: Readonly<Record<number, PullGiven>>,
	{
		may = {},
		frozen = false,
		workplace = WORKPLACE,
		at = "todo",
		data = {},
	}: {
		readonly may?: May;
		readonly frozen?: boolean;
		readonly workplace?: Workplace | null;
		/** What the page shows: the whole board, or one number alone. */
		readonly at?: Props["route"]["value"];
		/** What the board has in place of what is made up here. */
		readonly data?: Partial<Props["held"]["data"]>;
	} = {},
) {
	const calls: Call[] = [];
	const methods = (...names: string[]) =>
		Object.fromEntries(
			names.map((name) => [
				name,
				async (args: unknown) => {
					calls.push([name, args]);
					return null;
				},
			]),
		);
	const all = Object.entries(given).map(([number, one]) => ({ number: Number(number), ...one }));
	const issues: Snapshot["issues"] = all.map(({ number }) => ({
		number: number - 10,
		title: `Issue ${number - 10}`,
		url: `https://github.com/acme/app/issues/${number - 10}`,
		labels: ["ready-for-agent"],
		blockedBy: 0,
	}));
	const pulls = all.map(
		({ number, pull }): Pull => ({
			number,
			title: `Pull ${number}`,
			url: `https://github.com/acme/app/pull/${number}`,
			draft: false,
			held: false,
			base: "main",
			conflict: false,
			checks: "passed",
			issues: [number - 10],
			...pull,
		}),
	);
	const held = {
		data: {
			repo: "acme/app",
			snapshot: { repo: "acme/app", defaultBranch: "main", issues, pulls, epics: [], landed: [] },
			freshness: { asked: 1, checked: Date.now(), problem: "none" },
			triaged: [],
			frozen,
			workplace,
			queue: { paused: 0, left: [] },
			heads: all.flatMap(({ number, head }) =>
				head === null
					? []
					: [{ pull: number, head: commit(1), merge: "clean", skipped: [], unclear: false, ...head }],
			),
			reviews: all.flatMap(({ number, review }): Review[] =>
				review === undefined
					? []
					: [
							{
								pull: number,
								issue: number - 10,
								stage: "reviewed",
								since: Date.now() as Review["since"],
								head: commit(1),
								base: "main",
								session: "r1" as SessionId,
								trouble: null,
								report: null,
								answers: [],
								before: null,
								due: false,
								returned: "",
								...review,
							},
						],
			),
			remains: [],
			merged: [],
			rounds: all.map(({ number, back = 0 }) => ({ issue: number - 10, findingsBack: back, fixesBack: back })),
			merges: all.flatMap(({ number, merge }): Merge[] =>
				merge === undefined
					? []
					: [
							{
								pull: number,
								stage: "asked",
								head: commit(1),
								base: "main",
								problem: "none",
								detail: "",
								...merge,
							},
						],
			),
			runs: all.flatMap(({ number, run }): Run[] =>
				run === undefined
					? []
					: [
							{
								issue: number - 10,
								stage: "pr",
								since: Date.now() as Run["since"],
								session: `s${number}` as SessionId,
								base: "main",
								branch: `crunch/${number - 10}`,
								worktree: `/wt/${number - 10}`,
								answered: false,
								halting: false,
								report: { outcome: "pr", pull: number, checked: "npm test passed", toCheck: "Nothing" },
								trouble: null,
								...run,
							},
						],
			),
			...data,
		},
		can: {
			...(may.code === false
				? {}
				: {
						code: methods(
							"reviewPull",
							"sendBack",
							"showSession",
							"queueIssue",
							"stopRun",
							"answerRun",
							"resumeQueue",
							"dismissLeft",
						),
					}),
			...(may.merge === false ? {} : { merge: methods("mergePull") }),
			...(may.triage === true ? { triage: methods("startTriage", "applyVerdict", "showSession") } : {}),
		},
	} as unknown as Props["held"];
	const route = { value: at, go: (to: unknown) => calls.push(["go", to]) } as unknown as Props["route"];
	return { calls, view: <BoardScreen {...({ held, route } as Props)} /> };
}
