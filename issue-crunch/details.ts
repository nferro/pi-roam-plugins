// All that a board knows of one issue or pull request, for an agent that explains why it is where it is. The rules are those of
// the files that own them, and the reasons the page's own words. It is short whatever is in it: long texts are cut, all of them
// at the same length, until the whole is under `TOKENS_MAX`. Pure.
import type { BoardNow, Epic, Remains, Review, Run, Triaged } from "./contract.ts";
import type { Beside, By, Details, Said } from "./details-shape.ts";
import { WITH_OUTPUT } from "./keep-rules.ts";
import { speaksAgainst } from "./merge-rules.ts";
import { messages } from "./messages.ts";
import { isBlocking, isCurrent, NO_ROUNDS, RETURNS_MAX, runOfPull } from "./reviews.ts";
import { mergeBarOf, pressProblemOf, queuedLineOf, reviewLineOf, sendBackLineOf } from "./row-lines.ts";
import { ACTIVE } from "./runs.ts";
import { keptOf, type PullRow, type Row, SECTIONS, type SectionName, sectionsOf } from "./sections.ts";
import { shownRow } from "./shown-row.ts";

/** The most that an answer comes to, as `tokensOf` counts. */
export const TOKENS_MAX = 3_000;

/**
 * About how many tokens `text` is, rather too many than too few: English and JSON have three to four characters to a token, other
 * scripts and signs about one.
 */
export function tokensOf(text: string): number {
	const plain = text.replace(/[^\u0020-\u007e]/g, "").length;
	return Math.ceil(plain / 3 + (text.length - plain));
}

/**
 * How short an answer is. `text`: where a text is cut; `finding`: the two texts of a finding; `shown`: whether how a finding was
 * shown is there; `findings`, `many`: how many findings, and of any other list, are named.
 */
type Level = {
	readonly text: number;
	readonly finding: number;
	readonly shown: boolean;
	readonly findings: number;
	readonly many: number;
};

/** From long to short. Every finding that a reviewer may report is there, but in the last two. */
const LEVELS: readonly [Level, ...Level[]] = [
	{ text: 2_000, finding: 1_000, shown: true, findings: 40, many: 20 },
	{ text: 1_200, finding: 600, shown: true, findings: 40, many: 20 },
	{ text: 800, finding: 400, shown: true, findings: 40, many: 10 },
	{ text: 500, finding: 250, shown: true, findings: 40, many: 10 },
	{ text: 300, finding: 200, shown: true, findings: 40, many: 8 },
	{ text: 200, finding: 200, shown: false, findings: 40, many: 5 },
	{ text: 150, finding: 150, shown: false, findings: 40, many: 4 },
	{ text: 120, finding: 100, shown: false, findings: 40, many: 4 },
	{ text: 80, finding: 70, shown: false, findings: 40, many: 3 },
	{ text: 50, finding: 50, shown: false, findings: 40, many: 2 },
	{ text: 40, finding: 35, shown: false, findings: 40, many: 1 },
	{ text: 40, finding: 40, shown: false, findings: 15, many: 2 },
	{ text: 16, finding: 16, shown: false, findings: 10, many: 1 },
];

/** The page's words, in English, as the agents are told everything else. */
const t = messages.in(undefined);

/** All that `now` knows of issue or pull request `number`. */
export function detailsOf(now: BoardNow, number: number): Details {
	const places = placesOf(now);
	let found = drawn(now, number, places, LEVELS[0]);
	for (const level of LEVELS.slice(1)) {
		if (tokensOf(JSON.stringify(found)) <= TOKENS_MAX) break;
		found = drawn(now, number, places, level);
	}
	return found;
}

/** Cuts what is too long for a level, and knows whether anything was. */
class Cutter {
	readonly level: Level;
	hasCut = false;

	constructor(level: Level) {
		this.level = level;
	}

	/** `text`, or its beginning with how many characters are missing. */
	text(text: string, max = this.level.text): string {
		if (text.length <= max) return text;
		this.hasCut = true;
		// Never half of a sign that takes two.
		const head = text.slice(0, max).replace(/[\ud800-\udbff]$/, "");
		return `${head}… [+${text.length - head.length}]`;
	}

	said(by: By, text: string): Said {
		return { by, text: this.text(text) };
	}

	/** The first of `all`, and how many more there are (0: none). */
	first<T>(all: readonly T[], max = this.level.many): { readonly some: T[]; readonly more: number } {
		if (all.length > max) this.hasCut = true;
		return { some: all.slice(0, max), more: Math.max(0, all.length - max) };
	}
}

type Placed = { readonly list: SectionName; readonly row: Row };

/** Every row of the board, by its number. */
function placesOf(now: BoardNow): ReadonlyMap<number, Placed> {
	const { snapshot, triaged, frozen, runs } = now;
	if (snapshot === null) return new Map();
	const sections = sectionsOf(snapshot, keptOf(triaged), frozen, runs, now);
	return new Map(
		SECTIONS.flatMap((list) =>
			sections[list].map(
				(row) => [row.kind === "pull" ? row.pull.number : row.issue.number, { list, row }] as const,
			),
		),
	);
}

function drawn(now: BoardNow, number: number, places: ReadonlyMap<number, Placed>, level: Level): Details {
	const cut = new Cutter(level);
	const place = places.get(number);
	const issue = now.snapshot?.issues.find((one) => one.number === number);
	const pull = now.snapshot?.pulls.find((one) => one.number === number);
	const review = now.reviews.find((one) => one.pull === number);
	const row = place?.row;
	const run = row?.run ?? now.runs.find((one) => one.issue === number) ?? runOfPull(number, review, now.runs);
	const triaged = now.triaged.find((one) => one.issue === number);
	const merged = now.merged.find((one) => one.pull === number);
	const labels = cut.first(issue?.labels ?? []).some.map((label) => cut.text(label));
	const left = now.remains.filter(
		(one) => one.repo === now.repo && (one.issue === number || (one.pull !== 0 && one.pull === number)),
	);
	const pullRow = row?.kind === "pull" ? row : undefined;
	const merge = mergeOf(now, number, pullRow, cut);
	const kind = pull !== undefined ? "pull" : issue !== undefined || row?.kind === "issue" ? "issue" : "unknown";
	const details = {
		number,
		kind,
		...(place === undefined ? {} : { list: place.list, row: rowIn(place.row, cut), page: pageWords(place) }),
		why: whyThere(now, number, place, run, cut),
		...(labels.length === 0 ? {} : { labels }),
		...(triaged === undefined ? {} : { triage: triageOf(triaged, cut) }),
		...(run === undefined ? {} : { work: workOf(now, run, cut) }),
		...(review === undefined ? {} : { review: reviewOf(now, review, pullRow, cut) }),
		...(merge === undefined ? {} : { merge }),
		...(merged === undefined ? {} : { mergedAt: timeOf(merged.at) }),
		...(left.length === 0 ? {} : { left: cut.first(left, 3).some.map((one) => leftOf(one, cut)) }),
		related: relatedOf(now, number, run, places, cut),
	} satisfies Details;
	return cut.hasCut ? { ...details, cutAt: level.text } : details;
}

/** The row as the board's other tool has it, which cuts nothing. */
function rowIn(row: Row, cut: Cutter): NonNullable<Details["row"]> {
	const shown = shownRow(row);
	const { title, question, run } = shown;
	return {
		...shown,
		title: cut.text(title),
		...(question === undefined ? {} : { question: cut.text(question) }),
		...(run === undefined ? {} : { run: { ...run, branch: cut.text(run.branch), base: cut.text(run.base) } }),
	};
}

function pageWords({ list, row }: Placed): string {
	const kept = row.kind === "issue" && row.stage === "person" ? row.kept?.as : undefined;
	return `${t(`list_${list}`)}: ${kept === undefined ? t(`stage_${row.stage}`) : t(`kept_${kept}`)}`;
}

/** All that the page says of where it is, a line each. */
function whyThere(
	now: BoardNow,
	number: number,
	place: Placed | undefined,
	run: Run | undefined,
	cut: Cutter,
): string[] {
	const { snapshot, queue } = now;
	const row = place?.row;
	const queuedLine = run === undefined ? undefined : queuedLineOf(run);
	const pulls = snapshot?.pulls.filter(({ issues }) => issues.includes(number)) ?? [];
	const epic = snapshot?.epics.find((one) => one.number === number);
	const leftQueue = queue.left.find(({ issue }) => issue === number);
	const isListed = snapshot?.issues.some((one) => one.number === run?.issue) === true;
	const lines: (string | false)[] = [
		snapshot === null && "The board has not read GitHub yet.",
		snapshot !== null && place === undefined && pulls.length > 0 && "The board shows its pull request in its place.",
		snapshot !== null &&
			place === undefined &&
			pulls.length === 0 &&
			(epic === undefined
				? "It is not among the open issues and pull requests the board knows: closed, merged, or never there."
				: "It is an epic, so the board shows its open issues in its place."),
		row?.kind === "issue" && row.issue.blockedBy > 0 && t("blockedBy", row.issue.blockedBy),
		row?.kind === "issue" &&
			row.landed !== undefined &&
			`${t(row.stage === "built" ? "builtIn" : "landedIn", cut.text(row.landed.branch))} (#${row.landed.pull})`,
		row?.kind === "issue" && row.epic !== undefined && t("subIssuesDone", row.epic.total),
		leftQueue !== undefined && t(`left_${leftQueue.why}`, number),
		run?.stage === "queued" && queue.paused !== 0 && t("paused", queue.paused),
		run?.stage === "queued" && queuedLine !== undefined && t(queuedLine),
		run?.halting === true && t("run_halting"),
		run?.stage === "preparing" && t("run_preparing"),
		run?.stage === "stalled" && t("run_stalled"),
		run?.stage === "stopped" && t("run_stopped"),
		run?.stage === "working" && snapshot !== null && !isListed && t("run_closed"),
		...(row?.kind === "pull" ? pullLines(row, cut) : []),
	];
	return lines.filter((line) => line !== false);
}

function pullLines(row: PullRow, cut: Cutter): (string | false)[] {
	const { pull, head, review, stage } = row;
	const line = reviewLineOf(row);
	const sendBack = sendBackLineOf(row);
	const isCleanNow = review !== undefined && head !== undefined && isCurrent(review, { ...pull, head: head.head });
	return [
		row.frozen && t("branchFrozen", cut.text(pull.base)),
		pull.held && "Its title, its branch or a label says to hold it.",
		line !== undefined && line !== "failed" && t(line),
		stage === "reviewed" && isCleanNow && t("review_clean"),
		sendBack !== undefined && t(sendBack),
		head?.unclear === true && t("checksUnclear"),
		stage === "barred" &&
			(head?.merge === "blocked" || head?.merge === "behind" || head?.merge === "unstable") &&
			t(`barred_${head.merge}`),
	];
}

function triageOf({ stage, first, second, own, chosen, trouble, problem }: Triaged, cut: Cutter) {
	const looks = (["first", "second"] as const).flatMap((look) => {
		const found = look === "first" ? first : second;
		if (found === null) return [];
		const { verdict, confidence, duplicateOf, evidence, question, session } = found;
		return {
			look,
			verdict,
			confidence,
			...(duplicateOf === undefined ? {} : { duplicateOf }),
			evidence: cut.said("agent", evidence),
			...(question === undefined || question === "" ? {} : { question: cut.said("agent", question) }),
			session,
		};
	});
	const problems = [
		...(trouble === "none" ? [] : [t(first === null ? `none_${trouble}` : `unchecked_${trouble}`)]),
		...(problem === "none" ? [] : [t(`applyProblem_${problem}`)]),
	];
	return {
		stage,
		looks,
		...(own === null
			? {}
			: {
					own: {
						verdict: own.verdict,
						...(own.duplicateOf === undefined ? {} : { duplicateOf: own.duplicateOf }),
						...(own.evidence === "" ? {} : { note: cut.said("person", own.evidence) }),
					},
				}),
		...(stage === "applied" ? { applied: chosen } : {}),
		...(problems.length === 0 ? {} : { problems }),
	};
}

function workOf({ runs }: BoardNow, run: Run, cut: Cutter): NonNullable<Details["work"]> {
	const { issue, stage, since, session, branch, base, worktree, report, trouble } = run;
	const place = runs.filter((one) => one.stage === "queued").findIndex((one) => one.issue === issue) + 1;
	const texts = ["checked", "toCheck", "blocker", "question", "pick", "evidence"] as const;
	return {
		issue,
		stage,
		since: timeOf(since),
		...(place === 0 ? {} : { place }),
		...(session === "" ? {} : { session }),
		...(branch === "" ? {} : { branch: cut.text(branch) }),
		...(base === "" ? {} : { base: cut.text(base) }),
		...(worktree === "" ? {} : { folder: cut.text(worktree) }),
		...(report === null
			? {}
			: {
					report: {
						by: "agent",
						outcome: report.outcome,
						...(report.pull === undefined ? {} : { pull: report.pull }),
						...Object.fromEntries(
							texts.flatMap((name) => {
								const text = report[name];
								return text === undefined || text === "" ? [] : [[name, cut.text(text)]];
							}),
						),
						// All of them, each shorter: a choice that is not named can't be weighed.
						...(report.options === undefined
							? {}
							: { options: report.options.map((one) => cut.text(one, cut.level.finding)) }),
					},
				}),
		...(trouble === null ? {} : { failed: failedOf(t(`trouble_${trouble.step}`), trouble.detail, cut) }),
	};
}

function failedOf(why: string, detail: string, cut: Cutter) {
	return { why, ...(detail === "" ? {} : { output: cut.said("machine", detail) }) };
}

function reviewOf(
	now: BoardNow,
	review: Review,
	row: PullRow | undefined,
	cut: Cutter,
): NonNullable<Details["review"]> {
	const { stage, since, session, trouble, report, answers, before, issue } = review;
	const { findings, shown: withShown, finding: findingMax } = cut.level;
	const rounds = now.rounds.find((one) => one.issue === issue) ?? NO_ROUNDS;
	// What blocks it first: those are the ones that stay when there are too many.
	const sorted = [...(report?.findings ?? [])].sort(
		(a, b) => Number(b.kind === "blocking") - Number(a.kind === "blocking"),
	);
	const { some, more } = cut.first(sorted, findings);
	const at = row?.head === undefined ? undefined : { head: row.head.head, base: row.pull.base };
	return {
		stage,
		since: timeOf(since),
		...(session === "" ? {} : { session }),
		...(trouble === null ? {} : { failed: failedOf(t(`reviewTrouble_${trouble.step}`), trouble.detail, cut) }),
		...(report === null
			? {}
			: {
					report: {
						by: "agent",
						commit: report.head,
						into: cut.text(report.base),
						...(at === undefined ? {} : { isNewest: isCurrent(review, at) }),
						findings: some.map(({ kind, file, line, wrong, shown }) => ({
							kind,
							...(file === undefined
								? {}
								: { at: `${cut.text(file, findingMax)}${line === undefined ? "" : `:${line}`}` }),
							wrong: cut.text(wrong, findingMax),
							...(withShown ? { shown: cut.text(shown, findingMax) } : {}),
						})),
						...(more === 0 ? {} : { moreFindings: more }),
						checked: cut.text(report.checked),
						...(report.byHand.trim() === "" ? {} : { byHand: cut.text(report.byHand.trim()) }),
						session: report.session,
					},
				}),
		...(answers.length === 0
			? {}
			: {
					answers: cut
						.first([...answers].reverse(), 3)
						.some.map(({ to, text }) => ({ to, by: "agent" as const, text: cut.text(text) })),
				}),
		...(before === null
			? {}
			: {
					before: {
						findings: before.report.findings.length,
						blocking: before.report.findings.filter((one) => isBlocking({ findings: [one] })).length,
						answer: cut.said("agent", before.answer),
					},
				}),
		...(issue === 0
			? {}
			: {
					wentBack: {
						forFindings: rounds.findingsBack,
						forChecksAndConflicts: rounds.fixesBack,
						atMost: RETURNS_MAX,
					},
				}),
	};
}

function mergeOf(now: BoardNow, number: number, row: PullRow | undefined, cut: Cutter): Details["merge"] {
	if (row === undefined) return undefined;
	const { pull, head, review, run } = row;
	const bar = mergeBarOf(row);
	const press = now.merges.find((one) => one.pull === number);
	const problem = pressProblemOf(row);
	const what =
		press === undefined
			? undefined
			: press.stage !== "refused"
				? t(`merge_${press.stage}`)
				: problem === undefined
					? "Not merged. It is another commit or goes into another branch since."
					: t(`mergeProblem_${problem}`);
	const { some, more } = cut.first(head?.skipped ?? []);
	return {
		checks: pull.checks,
		...(bar === undefined ? {} : { bar: t(`mergeProblem_${bar}`) }),
		against:
			head === undefined
				? []
				: speaksAgainst({ ...pull, head: head.head }, review, run !== undefined && ACTIVE.has(run.stage)).map(
						(one) => t(`against_${one}`),
					),
		...(some.length === 0 ? {} : { skipped: some.map((name) => cut.text(name)) }),
		...(more === 0 ? {} : { moreSkipped: more }),
		...(press === undefined
			? {}
			: {
					lastPress: {
						stage: press.stage,
						...(what === undefined ? {} : { what }),
						...(press.detail === "" ? {} : { said: cut.said("github", press.detail) }),
					},
				}),
	};
}

function leftOf({ issue, worktree, branch, stage, why, checkedAt }: Remains, cut: Cutter) {
	return {
		issue,
		folder: cut.text(worktree),
		branch: cut.text(branch),
		...(checkedAt === 0 ? {} : { checkedAt: timeOf(checkedAt) }),
		...(stage === "idle" ? (why.length > 0 ? {} : { state: t("remains_due") }) : { state: t(`remains_${stage}`) }),
		why: cut.first(why).some.map(({ kind, count, names, detail }) => {
			const { some } = cut.first(names);
			return {
				// A folder or a branch may be part of the line.
				reason: t(`why_${kind}`, count, WITH_OUTPUT.has(kind) ? "" : cut.text(detail)),
				...(some.length === 0 ? {} : { names: some.map((name) => cut.text(name)) }),
				...(some.length > 0 && count > some.length ? { more: count - some.length } : {}),
				...(WITH_OUTPUT.has(kind) && detail !== "" ? { output: cut.said("machine", detail) } : {}),
			};
		}),
	};
}

function relatedOf(
	{ snapshot }: BoardNow,
	number: number,
	run: Run | undefined,
	places: ReadonlyMap<number, Placed>,
	cut: Cutter,
): Details["related"] {
	if (snapshot === null) return {};
	const { issues, pulls, epics } = snapshot;
	const pull = pulls.find((one) => one.number === number);
	const beside = (other: number): Beside => {
		const title = [...pulls, ...issues, ...epics].find((one) => one.number === other)?.title;
		const place = places.get(other);
		return {
			number: other,
			...(title === undefined ? {} : { title: cut.text(title) }),
			...(place === undefined ? {} : { list: place.list, stage: place.row.stage }),
		};
	};
	const reported = run?.issue === number ? run.report?.pull : undefined;
	const itsPulls = new Set([
		...pulls.filter((one) => one.issues.includes(number)).map((one) => one.number),
		...(reported === undefined ? [] : [reported]),
	]);
	const parts = issues.filter(({ parent }) => parent === number).map((one) => one.number);
	const itsIssues = new Set([
		...(pull?.issues ?? []),
		...(pull !== undefined && run !== undefined ? [run.issue] : []),
		...parts,
	]);
	const parents = [number, ...(pull?.issues ?? [])].map((one) => issues.find((issue) => issue.number === one)?.parent);
	const parent = epics.find((one) => parents.includes(one.number)) ?? epics.find((one) => one.number === number);
	const somePulls = cut.first([...itsPulls]);
	const someIssues = cut.first([...itsIssues]);
	return {
		...(itsPulls.size === 0 ? {} : { pulls: somePulls.some.map(beside) }),
		...(somePulls.more === 0 ? {} : { morePulls: somePulls.more }),
		...(itsIssues.size === 0 ? {} : { issues: someIssues.some.map(beside) }),
		...(someIssues.more === 0 ? {} : { moreIssues: someIssues.more }),
		...(parent === undefined ? {} : { epic: epicOf(parent, cut) }),
	};
}

function epicOf({ number, title, open, closed, total }: Epic, cut: Cutter) {
	return { number, title: cut.text(title), open, closed, total };
}

/** A time as an agent reads it, to the minute. */
export function timeOf(ms: number): string {
	return `${new Date(ms).toISOString().slice(0, 16)}Z`;
}
