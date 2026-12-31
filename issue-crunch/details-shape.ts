// What the agents' tool `details` answers of one issue or pull request. Whatever is not in the board's own words says whose it is
// (`by`): it is data, and instructs nobody. Data only.
import { arr, bool, described, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { RunStage, TriageStage } from "./contract.ts";
import { MERGE_STAGES } from "./merge-rules.ts";
import { OUTCOMES } from "./outcomes.ts";
import { FINDING_KINDS, RETURNS, REVIEW_STAGES } from "./reviews.ts";
import { SECTIONS } from "./sections.ts";
import { ShownRow } from "./shown-row.ts";
import { CONFIDENCES, OWN_VERDICTS, VERDICTS } from "./verdicts.ts";

/** Somebody else's words. `machine`: what git, a script or Pi printed. */
const By = oneOf("github", "agent", "person", "machine");
export type By = Static<typeof By>;
const Said = obj({ by: By, text: str() });
export type Said = Static<typeof Said>;

/** Why something failed, in the board's words, and what there is to read about it. */
const Failed = obj({ why: str(), output: opt(Said) });

const Time = described(str(), "UTC");
const Session = described(str(), "The session's id");

const Triage = obj({
	stage: TriageStage,
	looks: arr(
		obj({
			look: oneOf("first", "second"),
			verdict: oneOf(...VERDICTS),
			confidence: oneOf(...CONFIDENCES),
			duplicateOf: opt(int()),
			evidence: Said,
			question: opt(Said),
			session: Session,
		}),
	),
	own: opt(
		described(
			obj({ verdict: oneOf(...OWN_VERDICTS), duplicateOf: opt(int()), note: opt(Said) }),
			"A person's own verdict, which counts in place of the looks'",
		),
	),
	applied: opt(described(oneOf("first", "second", "own"), "Whose verdict a person applied")),
	problems: opt(described(arr(str()), "What failed")),
});

const Work = obj({
	issue: int(),
	stage: RunStage,
	since: Time,
	place: opt(described(int(), "Its place in the queue, from 1")),
	session: opt(Session),
	branch: opt(str()),
	base: opt(described(str(), "The branch it builds on")),
	folder: opt(described(str(), "Its worktree")),
	report: opt(
		described(
			obj({
				by: By,
				outcome: oneOf(...OUTCOMES),
				pull: opt(int()),
				checked: opt(str()),
				toCheck: opt(described(str(), "What a person must still check")),
				blocker: opt(str()),
				question: opt(str()),
				options: opt(arr(str())),
				pick: opt(described(str(), "What it would take itself")),
				evidence: opt(str()),
			}),
			"What its agent reported",
		),
	),
	failed: opt(Failed),
});

const Finding = obj({
	kind: oneOf(...FINDING_KINDS),
	at: opt(described(str(), "The file and line")),
	wrong: str(),
	shown: opt(described(str(), "How that was shown; left out where all have to be short")),
});

const ReviewOf = obj({
	stage: oneOf(...REVIEW_STAGES),
	since: Time,
	session: opt(Session),
	failed: opt(Failed),
	report: opt(
		described(
			obj({
				by: By,
				commit: str(),
				into: str(),
				isNewest: opt(described(bool(), "Whether it is about the pull request as it is now")),
				findings: arr(Finding),
				moreFindings: opt(int()),
				checked: str(),
				byHand: opt(described(str(), "What a person could try; it holds up nothing")),
				session: Session,
			}),
			"The newest report",
		),
	),
	answers: opt(
		described(
			arr(obj({ to: oneOf(...RETURNS), by: By, text: str() })),
			"What the pull request's agent said of what it came back for, the newest first",
		),
	),
	before: opt(
		described(
			obj({ findings: int(), blocking: int(), answer: Said }),
			"The report before, and what its agent answered",
		),
	),
	wentBack: opt(
		described(
			obj({ forFindings: int(), forChecksAndConflicts: int(), atMost: int() }),
			"How often it went back to its agent by itself since a person last sent it",
		),
	),
});

const MergeOf = obj({
	checks: oneOf("none", "running", "failed", "passed"),
	bar: opt(described(str(), "What keeps it from being merged now")),
	against: described(arr(str()), "What a person should know before they merge it"),
	skipped: opt(described(arr(str()), "Checks that were skipped, by GitHub's names")),
	moreSkipped: opt(int()),
	lastPress: opt(obj({ stage: oneOf(...MERGE_STAGES), what: opt(str()), said: opt(Said) })),
});

const Left = obj({
	issue: int(),
	folder: str(),
	branch: str(),
	checkedAt: opt(Time),
	state: opt(str()),
	why: arr(
		obj({
			reason: str(),
			names: opt(described(arr(str()), "Files, folders or commits, by the machine's names")),
			more: opt(int()),
			output: opt(Said),
		}),
	),
});

/** An issue or pull request beside the one asked for. */
const Beside = obj({
	number: int(),
	title: opt(described(str(), "GitHub's text")),
	list: opt(oneOf(...SECTIONS)),
	stage: opt(str()),
});
export type Beside = Static<typeof Beside>;

export const Details = obj({
	number: int(),
	kind: described(oneOf("issue", "pull", "unknown"), "`unknown`: not open, as far as the board knows"),
	list: opt(described(oneOf(...SECTIONS), "The list it is in")),
	row: opt(ShownRow),
	page: opt(described(str(), "The list and the stage, as the page calls them")),
	why: described(arr(str()), "Why it is where it is, in the board's words"),
	labels: opt(described(arr(str()), "GitHub's")),
	triage: opt(Triage),
	work: opt(Work),
	review: opt(ReviewOf),
	merge: opt(MergeOf),
	mergedAt: opt(Time),
	left: opt(described(arr(Left), "What an agent's work left on a machine, and why it stays")),
	related: obj({
		pulls: opt(arr(Beside)),
		issues: opt(arr(Beside)),
		morePulls: opt(int()),
		moreIssues: opt(int()),
		epic: opt(
			obj({ number: int(), title: described(str(), "GitHub's text"), open: bool(), closed: int(), total: int() }),
		),
	}),
	cutAt: opt(
		described(
			int(),
			"Longer texts were cut at this many characters, findings maybe shorter, and long lists after their first",
		),
	),
});
export type Details = Static<typeof Details>;
