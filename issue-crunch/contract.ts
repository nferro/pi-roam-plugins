// The board kind (`ferro.issue-crunch.board`): one GitHub repository's open issues, pull requests and epics, as the server
// last read them, and what triage found. Read sees it all and may ask for a fresh look; Edit names the repository; Triage,
// for people only, starts agents judging issues and applies what they found; Freeze, for people only too, says that
// nothing merges into the default branch for now; Code, people's as well, says where agents build issues, queues them, and
// has pull requests reviewed and what an agent left on a machine thrown away, and opens the board's coordinator; Merge, people's too, merges one. GitHub owns the
// issues and the pull requests: the board keeps a copy, and changes one only when a person applies a verdict or presses Merge.
// Data only: every facet imports it.
import {
	arr,
	bool,
	EpochMs,
	editor,
	evolve,
	type IdOf,
	int,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { PICKED_MAX } from "./batches.ts";
import { CLEAN_STAGES } from "./clean-ups.ts";
import { WHYS } from "./keep-rules.ts";
import { AGAINST, MERGE_PROBLEMS, MERGE_STAGES, MERGE_STATES } from "./merge-rules.ts";
import { messages } from "./messages.ts";
import { OUTCOMES } from "./outcomes.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { FINDING_KINDS, RETURNS, REVIEW_STAGES, REVIEW_TROUBLES } from "./reviews.ts";
import { LEFT_WHY, RUN_STAGES, TROUBLES } from "./runs.ts";
import { CONFIDENCES, OWN_VERDICTS, VERDICTS } from "./verdicts.ts";

/** A board's one view (`ferro.issue-crunch.board`). */
export const BoardView = issueCrunchPlugin.view("board");

/** A repository as GitHub names it: `owner/name`. */
export const RepoName = str({ min: 3, max: 140, pattern: "^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$" });

/** An open issue. `parent`: its epic's number. `blockedBy`: how many open issues block it. */
export const Issue = obj({
	number: int(),
	title: str(),
	url: str(),
	labels: arr(str()),
	parent: opt(int()),
	blockedBy: int(),
});
export type Issue = Static<typeof Issue>;

/** What a pull request's checks came to, taken together. */
export const Checks = oneOf("none", "running", "failed", "passed");

/** An open pull request. `issues`: the issues it says it closes. `conflict`: it no longer merges cleanly. */
export const Pull = obj({
	number: int(),
	title: str(),
	url: str(),
	draft: bool(),
	held: bool(),
	base: str(),
	conflict: bool(),
	checks: Checks,
	issues: arr(int()),
});
export type Pull = Static<typeof Pull>;

/** An issue with sub-issues, open or closed: how many it has, and how many of them are closed. */
export const Epic = obj({ number: int(), title: str(), url: str(), open: bool(), total: int(), closed: int() });
export type Epic = Static<typeof Epic>;

/**
 * An open issue whose pull request was merged into `branch`, which is not the default branch. `inDefault`: that branch
 * has since been merged into the default one, so the work is there and only the issue is still open.
 */
export const Landed = obj({ issue: int(), pull: int(), url: str(), branch: str(), inDefault: bool() });
export type Landed = Static<typeof Landed>;

/** What GitHub said, at one look. */
export const Snapshot = obj({
	repo: RepoName,
	defaultBranch: str(),
	issues: arr(Issue),
	pulls: arr(Pull),
	epics: arr(Epic),
	landed: arr(Landed),
});
export type Snapshot = Static<typeof Snapshot>;

/**
 * Why the last look failed (`none`: it didn't): `missing` (no such repository for this login), `login` (gh is signed
 * out), `program` (no gh on Pi's machine), `limited` (GitHub's rate limit), `failed` (anything else: the network).
 */
export const Problem = oneOf("none", "missing", "login", "program", "limited", "failed");
export type Problem = Static<typeof Problem>;

/** How fresh a board is: when a look was last asked for and last ended (0: never), and what went wrong in it. */
export const Freshness = obj({ asked: EpochMs, checked: EpochMs, problem: Problem });
export type Freshness = Static<typeof Freshness>;

/** A verdict as an agent reports it (see `Finding`). */
const FINDING = {
	verdict: oneOf(...VERDICTS),
	evidence: str({ min: 1, max: 2_000 }),
	confidence: oneOf(...CONFIDENCES),
	question: opt(str({ max: 1_000 })),
	duplicateOf: opt(int({ min: 1 })),
};

/** One agent's verdict on an issue, and the session it came from. */
export const Judged = obj({ ...FINDING, session: SessionId });
export type Judged = Static<typeof Judged>;

/**
 * Where an issue is in triage: `queued` for a session, `judging`, `checking` (a second look at a verdict that would close
 * it is due or under way), `judged` (a person's turn), `applying` on GitHub, `applied`; or no verdict came: its session
 * `failed` twice, or `stalled`.
 */
export const TriageStage = oneOf("queued", "judging", "checking", "judged", "applying", "applied", "failed", "stalled");
export type TriageStage = Static<typeof TriageStage>;

/** The stages in which an issue can't be picked: a session, or GitHub, is at work on it. */
export const BUSY: ReadonlySet<TriageStage> = new Set(["queued", "judging", "checking", "applying"]);

/** Which of an issue's two looks: the first, or the second that checks a verdict closing it. */
export const Look = oneOf("first", "second");
export type Look = Static<typeof Look>;

/** Why the last press to apply changed nothing: a look's problem, `denied` (the login may not write) or `label` (no such label). */
export const ApplyProblem = oneOf("none", "missing", "login", "program", "limited", "failed", "denied", "label");
export type ApplyProblem = Static<typeof ApplyProblem>;

/** An issue in triage as version 2 of the kind has it. Of a shipped version: it stays as it is. */
const TRIAGED_V2 = {
	issue: int(),
	stage: TriageStage,
	first: nullable(Judged),
	second: nullable(Judged),
	trouble: oneOf("none", "failed", "stalled"),
	session: str<SessionId>(),
	chosen: Look,
	problem: ApplyProblem,
};
export const TriagedV2 = obj(TRIAGED_V2);
export type TriagedV2 = Static<typeof TriagedV2>;

/** A person's own verdict on an issue (see `OwnFinding`). */
const OWN = {
	verdict: oneOf(...OWN_VERDICTS),
	evidence: str({ max: 2_000 }),
	duplicateOf: opt(int({ min: 1 })),
};
export const Own = obj(OWN);
export type Own = Static<typeof Own>;

/** Whose verdict a person applied: one look's, or their `own`. */
export const Choice = oneOf("first", "second", "own");
export type Choice = Static<typeof Choice>;

/**
 * An issue in triage. `trouble`: how the last session that owed a verdict on it ended without one, `session` that one
 * (`""`: none could be started). `chosen`: whose verdict a person applied. `own`: a person's own, which stands in for the
 * agents' (`null`: none).
 */
export const Triaged = obj({ ...TRIAGED_V2, chosen: Choice, own: nullable(Own) });
export type Triaged = Static<typeof Triaged>;

/** The models a board chose for triage and for second looks (`null`: none, so the first offered of a short list). */
export const TriageModels = obj({ first: nullable(ModelChoice), second: nullable(ModelChoice) });
export type TriageModels = Static<typeof TriageModels>;

/** Version 1 of the kind: a board that only reads. A shipped version stays as it is. */
export const BoardKindV1 = issueCrunchPlugin.thing("board", {
	version: 1,
	make: { atLeast: editor },
	state: { repo: str(), snapshot: nullable(Snapshot), freshness: Freshness },
	methods: {
		/** Asks for a look at GitHub now, not at the next one due. */
		refresh: method(),
		/** Names the board's repository; what was read of another one goes. */
		setRepo: method(obj({ repo: RepoName })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["repo", "snapshot", "freshness", "refresh"],
			atLeast: viewer,
		},
		edit: { label: messages.message("tickEdit"), gives: ["read", "setRepo"], atLeast: editor },
	},
	input: obj({ repo: opt(RepoName) }),
});

/** Version 2: triage. A shipped version stays as it is. */
export const BoardKindV2 = BoardKindV1.evolve(
	(e) =>
		e
			.addState("triaged", arr(TriagedV2))
			.addState("triageModels", TriageModels)
			// Refused with why when triage can't start here: asked before anyone picks issues.
			.addMethod("checkTriage", obj({}), nul())
			// Queues the open issues among `issues` that aren't in triage already; answers how many.
			.addMethod("startTriage", obj({ issues: arr(int(), { min: 1, max: PICKED_MAX }) }), int())
			.addMethod("setTriageModel", obj({ look: Look, model: nullable(ModelChoice) }), nul())
			// Applies the verdict of one look. `verdict` and `comment` are what the person saw: refused when they changed.
			.addMethod(
				"applyVerdict",
				obj({ issue: int(), look: Look, verdict: oneOf(...VERDICTS), comment: str() }),
				nul(),
			)
			.addMethod("dismissVerdict", obj({ issue: int() }), nul())
			// Brings a session of this board's triage back from the archive, so its transcript can be read.
			.addMethod("showSession", obj({ session: SessionId }), nul())
			.changeTick("read", {
				gives: ["repo", "snapshot", "freshness", "refresh", "triaged", "triageModels"],
			})
			.addTick("triage", {
				label: messages.message("tickTriage"),
				gives: [
					"read",
					"checkTriage",
					"startTriage",
					"setTriageModel",
					"applyVerdict",
					"dismissVerdict",
					"showSession",
				],
			}),
	{ for: { triage: "people" }, atLeast: { triage: editor } },
);

/** Version 3: the freeze, and a person's own verdict. A shipped version stays as it is. */
export const BoardKindV3 = BoardKindV2.evolve(
	(e) =>
		e
			.state("triaged", arr(Triaged))
			.addState("frozen", bool())
			.addMethod("setFrozen", obj({ frozen: bool() }), nul())
			// Keeps a person's own verdict on an issue and applies it. `comment` is what they saw, as for `applyVerdict`.
			.addMethod("applyOwnVerdict", obj({ issue: int(), ...OWN, comment: str() }), nul())
			.changeTick("read", {
				gives: ["repo", "snapshot", "freshness", "refresh", "triaged", "triageModels", "frozen"],
			})
			.changeTick("triage", {
				gives: [
					"read",
					"checkTriage",
					"startTriage",
					"setTriageModel",
					"applyVerdict",
					"applyOwnVerdict",
					"dismissVerdict",
					"showSession",
				],
			})
			.addTick("freeze", { label: messages.message("tickFreeze"), gives: ["read", "setFrozen"] }),
	{ for: { freeze: "people" }, atLeast: { freeze: editor } },
);

/** A full path on a machine that has `sh`: from its root, on one line. */
const MachinePath = str({ min: 2, max: 500, pattern: "^/[^\\u0000-\\u001f\\u007f]+$" });

/** The most agents that build at once for one board. */
export const AT_ONCE_MAX = 4;

/**
 * Where a board's agents build: a machine of the project, the clone (`repository`) their worktrees come from and the folder
 * those go in, how many at once, and what a person tells every one of them. `setup` runs on that machine, so setting it
 * takes the right to use it. `model`: `null` for the first offered of a short list.
 */
const WORKPLACE = {
	machine: MachineId,
	repository: MachinePath,
	worktrees: MachinePath,
	atOnce: int({ min: 1, max: AT_ONCE_MAX }),
	setup: str({ max: 20_000 }),
	checks: str({ max: 4_000 }),
	notes: str({ max: 4_000 }),
	model: nullable(ModelChoice),
};
export const Workplace = obj(WORKPLACE);
export type Workplace = Static<typeof Workplace>;

/** What an agent says about the issue it builds, by its outcome (`outcomes.ts` says what each one needs). */
const OUTCOME = {
	outcome: oneOf(...OUTCOMES),
	pull: opt(int({ min: 1 })),
	checked: opt(str({ max: 4_000 })),
	toCheck: opt(str({ max: 4_000 })),
	blocker: opt(str({ max: 4_000 })),
	question: opt(str({ max: 4_000 })),
	options: opt(arr(str({ min: 1, max: 1_000 }), { max: 10 })),
	pick: opt(str({ max: 1_000 })),
	evidence: opt(str({ max: 2_000 })),
};
export const CodeReport = obj(OUTCOME);
export type CodeReport = Static<typeof CodeReport>;

export const RunStage = oneOf(...RUN_STAGES);
export type RunStage = Static<typeof RunStage>;

/** Why a run failed: the step that did, and what there is to read about it (`""`: nothing). */
export const Trouble = obj({ step: oneOf(...TROUBLES), detail: str() });
export type Trouble = Static<typeof Trouble>;

/**
 * One issue being built (`runs.ts` says what each stage means). `since`: when it came to its stage. `session`: its newest
 * one (`""`: none yet). `worktree`: where its work is (`""`: nowhere yet). `answered`: it is queued to go on with a
 * person's answer. `halting`: its session is still being stopped.
 */
export const Run = obj({
	issue: int(),
	stage: RunStage,
	since: EpochMs,
	session: str<SessionId>(),
	base: str(),
	branch: str(),
	worktree: str(),
	answered: bool(),
	halting: bool(),
	report: nullable(CodeReport),
	trouble: nullable(Trouble),
});
export type Run = Static<typeof Run>;

/** The queue as a whole: the issue whose failure paused it (0: it isn't), and the issues that left it by themselves. */
export const Queue = obj({ paused: int(), left: arr(obj({ issue: int(), why: oneOf(...LEFT_WHY) })) });
export type Queue = Static<typeof Queue>;

/** Version 4: the issues agents build. A shipped version stays as it is, and so does every shape and list of names in it. */
export const BoardKindV4 = BoardKindV3.evolve(
	(e) =>
		e
			.addState("workplace", nullable(Workplace))
			.addState("runs", arr(Run))
			.addState("queue", Queue)
			// Refused for a person who may not use that machine in the project.
			.addMethod("setWorkplace", Workplace, nul())
			// Queues a ready issue, last. One that ran before goes on in its worktree.
			.addMethod("queueIssue", obj({ issue: int() }), nul())
			.addMethod("moveToTop", obj({ issue: int() }), nul())
			.addMethod("removeFromQueue", obj({ issue: int() }), nul())
			// Answers what the issue's agent asked; it goes on with it once there is a free slot, before all others.
			.addMethod("answerRun", obj({ issue: int(), answer: str({ min: 1, max: 10_000, pattern: "\\S" }) }), nul())
			// Ends an agent's work on the issue, or lets go of a run that ended badly. Its worktree stays.
			.addMethod("stopRun", obj({ issue: int() }), nul())
			.addMethod("resumeQueue", obj({}), nul())
			// Forgets the notes about issues that left the queue.
			.addMethod("dismissLeft", obj({}), nul())
			.changeTick("read", {
				gives: [
					"repo",
					"snapshot",
					"freshness",
					"refresh",
					"triaged",
					"triageModels",
					"frozen",
					"workplace",
					"runs",
					"queue",
				],
			})
			.addTick("code", {
				label: messages.message("tickCode"),
				gives: [
					"read",
					"setWorkplace",
					"queueIssue",
					"moveToTop",
					"removeFromQueue",
					"answerRun",
					"stopRun",
					"resumeQueue",
					"dismissLeft",
					"showSession",
				],
			}),
	{ for: { code: "people" }, atLeast: { code: editor } },
);

/** A commit, by its whole name. */
const Commit = str({ pattern: "^[0-9a-f]{40}$" });

/**
 * What a pull request's newest commit is, what GitHub says of merging it, and of its checks what `Pull`, whose shape has
 * shipped, has no place for: the names of those that were `skipped`, and whether there are too many to tell (`unclear`).
 */
export const Head = obj({
	pull: int(),
	head: str(),
	merge: oneOf(...MERGE_STATES),
	skipped: arr(str()),
	unclear: bool(),
});
export type Head = Static<typeof Head>;

/** What a reviewer found: where, what goes wrong, and how that was shown. */
export const ReviewFinding = obj({
	kind: oneOf(...FINDING_KINDS),
	file: opt(str({ max: 500 })),
	line: opt(int({ min: 1 })),
	wrong: str({ min: 1, max: 3_000 }),
	shown: str({ min: 1, max: 3_000 }),
});
export type ReviewFinding = Static<typeof ReviewFinding>;

/** What a reviewer reports: the commit it looked at, what it found and checked, and what a person should try (`""`: nothing). */
const REVIEWED = {
	head: Commit,
	findings: arr(ReviewFinding, { max: 40 }),
	checked: str({ min: 1, max: 6_000 }),
	byHand: str({ max: 4_000 }),
};

/** A report taken: also the branch the pull request went into then, and the session it came from. */
export const ReviewReport = obj({ ...REVIEWED, base: str(), session: SessionId });
export type ReviewReport = Static<typeof ReviewReport>;

/** Why a review failed: the step that did, and what there is to read about it (`""`: nothing). */
export const ReviewTrouble = obj({ step: oneOf(...REVIEW_TROUBLES), detail: str() });
export type ReviewTrouble = Static<typeof ReviewTrouble>;

/** Which report a person was shown: its session, and the commit and the branch it is about. */
export const ShownReview = obj({ session: SessionId, head: Commit, base: str() });
export type ShownReview = Static<typeof ShownReview>;

/** What the agent of a pull request said of what that came back to it for. */
export const Answer = obj({ to: oneOf(...RETURNS), text: str() });
export type Answer = Static<typeof Answer>;

/** An older report with what the pull request's agent answered to it. */
export const Answered = obj({ report: ReviewReport, answer: str() });
export type Answered = Static<typeof Answered>;

/** A pull request's review (`reviews.ts` says what each field means). */
export const Review = obj({
	pull: int(),
	issue: int(),
	stage: oneOf(...REVIEW_STAGES),
	since: EpochMs,
	head: str(),
	base: str(),
	session: str<SessionId>(),
	trouble: nullable(ReviewTrouble),
	report: nullable(ReviewReport),
	answers: arr(Answer),
	before: nullable(Answered),
	due: bool(),
	returned: oneOf("", ...RETURNS),
});
export type Review = Static<typeof Review>;

/**
 * How often the pull requests of issue `issue` went back to its agent by themselves since a person last sent one: for what a
 * review found, and for checks and conflicts. By issue, as its agent may open another pull request.
 */
export const Rounds = obj({ issue: int(), findingsBack: int(), fixesBack: int() });
export type Rounds = Static<typeof Rounds>;

/** Which of the two models that review: the one for a whole review, or the one that checks what became of its findings. */
export const ReviewLook = oneOf("review", "recheck");
export type ReviewLook = Static<typeof ReviewLook>;

/** The models a board chose for reviews (`null`: none, so the first offered of a short list). */
export const ReviewModels = obj({ review: nullable(ModelChoice), recheck: nullable(ModelChoice) });
export type ReviewModels = Static<typeof ReviewModels>;

/**
 * The newest press to merge a pull request, as the commit `head` into `base` (`merge-rules.ts` says what each stage and
 * problem means). `detail`: GitHub's words for a refusal (`""`: none).
 */
export const Merge = obj({
	pull: int(),
	stage: oneOf(...MERGE_STAGES),
	head: str(),
	base: str(),
	problem: oneOf("none", ...MERGE_PROBLEMS),
	detail: str(),
});
export type Merge = Static<typeof Merge>;

/** What speaks against merging a pull request, as a person was told. */
export const AgainstShown = arr(oneOf(...AGAINST), { max: AGAINST.length });

/**
 * What a person presses Merge on, just as they were shown it: the commit and the branch, all that speaks against it, the
 * checks that were skipped, and the review they could read (`null`: none).
 */
export const MergePress = obj({
	pull: int({ min: 1 }),
	head: Commit,
	base: str({ min: 1 }),
	against: AgainstShown,
	skipped: arr(str(), { max: 100 }),
	review: nullable(ShownReview),
});
export type MergePress = Static<typeof MergePress>;

/** Version 5: reviews and merging. A shipped version stays as it is, and so does every shape and list of names in it. */
export const BoardKindV5 = BoardKindV4.evolve(
	(e) =>
		e
			.addState("heads", arr(Head))
			.addState("reviews", arr(Review))
			.addState("rounds", arr(Rounds))
			.addState("reviewModels", ReviewModels)
			.addState("merges", arr(Merge))
			// Queues a review of an open pull request. Refused for a person who may not use the workplace's machine.
			.addMethod("reviewPull", obj({ pull: int({ min: 1 }) }), nul())
			// Sends a pull request back to the agent that wrote it, with all there is to fix and a person's `note` (`""`: none).
			// `review`: the one they read, refused when there is another by now.
			.addMethod(
				"sendBack",
				obj({ pull: int({ min: 1 }), note: str({ max: 10_000 }), review: nullable(ShownReview) }),
				nul(),
			)
			.addMethod("setReviewModel", obj({ look: ReviewLook, model: nullable(ModelChoice) }), nul())
			// Merges a pull request, once: refused when anything is not just what the person saw. The server looks at all of it
			// again just before.
			.addMethod("mergePull", MergePress, nul())
			.changeTick("read", {
				gives: [
					"repo",
					"snapshot",
					"freshness",
					"refresh",
					"triaged",
					"triageModels",
					"frozen",
					"workplace",
					"runs",
					"queue",
					"heads",
					"reviews",
					"rounds",
					"reviewModels",
					"merges",
				],
			})
			.changeTick("code", {
				gives: [
					"read",
					"setWorkplace",
					"queueIssue",
					"moveToTop",
					"removeFromQueue",
					"answerRun",
					"stopRun",
					"resumeQueue",
					"dismissLeft",
					"showSession",
					"reviewPull",
					"sendBack",
					"setReviewModel",
				],
			})
			.addTick("merge", { label: messages.message("tickMerge"), gives: ["read", "mergePull"] }),
	{ for: { merge: "people" }, atLeast: { merge: editor } },
);

/** Why something stays on a machine, or what would be lost with it (`keep-rules.ts` says what each kind means). */
export const Why = obj({ kind: oneOf(...WHYS), count: int(), names: arr(str()), detail: str() });

/** Names what a run left: the board's own run of `issue` (`orphan` is `""`), or one it let go of with its repository. */
const OF_REMAINS = { issue: int({ min: 1 }), orphan: str({ max: 100 }) };

/**
 * What a run left on its machine: the folder `worktree` and `branch`, for issue `issue` of `repo`. `pull`: the pull request it
 * reported (0: none). `stage` (`clean-ups.ts`): how far its removal is. `why`: what keeps it. `checkedAt`: when the board last
 * looked at it there (0: never). `mayCheck`, `mayThrow`: whether a person may have it checked again, or thrown away, now.
 */
export const Remains = obj({
	...OF_REMAINS,
	repo: str(),
	worktree: str(),
	branch: str(),
	pull: int(),
	stage: oneOf(...CLEAN_STAGES),
	why: arr(Why),
	checkedAt: EpochMs,
	mayCheck: bool(),
	mayThrow: bool(),
});
export type Remains = Static<typeof Remains>;

/**
 * What a person is shown before they throw something away: what would be `lost`, and the `bars` that keep it from anyone. `commit`
 * and `print` name just that, for the press. `at`: when it was looked at, by the server's clock.
 */
export const Loss = obj({
	worktree: str(),
	branch: str(),
	commit: str(),
	print: str(),
	at: EpochMs,
	lost: arr(Why),
	bars: arr(Why),
});
export type Loss = Static<typeof Loss>;

/** Version 6: what is left on the machines. A shipped version stays as it is, and so does every shape and list of names in it. */
export const BoardKindV6 = BoardKindV5.evolve(
	(e) =>
		e
			.addState("remains", arr(Remains))
			// `since`: when the run came to wait with the question the person saw. Refused when it asks something else by now.
			.args("answerRun", obj({ issue: int(), answer: str({ min: 1, max: 10_000, pattern: "\\S" }), since: EpochMs }))
			// Has the board look again at what keeps something, and clean it up if nothing does any more.
			.addMethod("checkRemains", obj(OF_REMAINS), nul())
			// Looks on the machine at what would be lost. Changes nothing there.
			.addMethod("lookAtRemains", obj(OF_REMAINS), Loss)
			// Removes the worktree, the branch and the run, once: refused when anything is not just what the person was shown.
			// The server looks at all of it again just before. `old`: that look was too long ago, so nothing was taken.
			.addMethod(
				"throwAway",
				obj({ ...OF_REMAINS, commit: str({ max: 64 }), print: str({ max: 64 }), at: EpochMs }),
				oneOf("taken", "old"),
			)
			// Forgets a run whose machine the project no longer has. What it left stays where it is: no machine is asked anything.
			.addMethod("forgetRun", obj(OF_REMAINS), nul())
			// Drops the word that a branch stays, once it was read. Changes nothing on a machine.
			.addMethod("dismissRemains", obj(OF_REMAINS), nul())
			.changeTick("read", {
				gives: [
					"repo",
					"snapshot",
					"freshness",
					"refresh",
					"triaged",
					"triageModels",
					"frozen",
					"workplace",
					"runs",
					"queue",
					"heads",
					"reviews",
					"rounds",
					"reviewModels",
					"merges",
					"remains",
				],
			})
			.changeTick("code", {
				gives: [
					"read",
					"setWorkplace",
					"queueIssue",
					"moveToTop",
					"removeFromQueue",
					"answerRun",
					"stopRun",
					"resumeQueue",
					"dismissLeft",
					"showSession",
					"reviewPull",
					"sendBack",
					"setReviewModel",
					"checkRemains",
					"lookAtRemains",
					"throwAway",
					"forgetRun",
					"dismissRemains",
				],
			}),
	{ for: { code: "people" }, atLeast: { code: editor } },
);

/** A pull request that the board saw merged, and when: a press on Merge here, or what an agent of the board opened. */
export const Merged = obj({ pull: int(), at: EpochMs });
export type Merged = Static<typeof Merged>;

/**
 * A board: its repository (`""`: none named yet), what GitHub last said of it (`null` before the first look; `heads`: of its
 * open pull requests, what version 1 had no place for), its triage, whether its default branch is `frozen`, the issues
 * agents build: where (`workplace`, `null`: nobody said yet), the `runs`, the queued ones in the order they start, and the
 * `queue`; the `reviews` and `merges` of its pull requests, with the `rounds` that those of an issue went; and what `remains` on
 * the machines of runs that are over.
 */
export const BoardKind = BoardKindV6.evolve(
	(e) =>
		e
			.addState("coordinator", str<SessionId>())
			.addState("merged", arr(Merged))
			// Answers the board's coordinator session, which is made if there is none, and brought back if it is archived. One
			// session, however often and by however many it is asked. Refused, with why, when it can't be made.
			.addMethod("openCoordinator", obj({}), SessionId)
			// Archives the coordinator session `seen` and answers a new one; if there is another by now, answers that.
			.addMethod("renewCoordinator", obj({ seen: SessionId }), SessionId)
			.changeTick("read", {
				gives: [
					"repo",
					"snapshot",
					"freshness",
					"refresh",
					"triaged",
					"triageModels",
					"frozen",
					"workplace",
					"runs",
					"queue",
					"heads",
					"reviews",
					"rounds",
					"reviewModels",
					"merges",
					"remains",
					"coordinator",
					"merged",
				],
			})
			.changeTick("code", {
				gives: [
					"read",
					"setWorkplace",
					"queueIssue",
					"moveToTop",
					"removeFromQueue",
					"answerRun",
					"stopRun",
					"resumeQueue",
					"dismissLeft",
					"showSession",
					"reviewPull",
					"sendBack",
					"setReviewModel",
					"checkRemains",
					"lookAtRemains",
					"throwAway",
					"forgetRun",
					"dismissRemains",
					"openCoordinator",
					"renewCoordinator",
				],
			}),
	{ for: { code: "people" }, atLeast: { code: editor } },
);

/** A board's id. */
export type BoardId = IdOf<typeof BoardKind>;
export const BoardId = str<BoardId>();

/** What an agent reports about one issue it was given; its fields are its tool's parameters too. */
export const REPORT = { issue: int({ min: 1 }), ...FINDING };
export const Report = obj(REPORT);
export type Report = Static<typeof Report>;

/**
 * Where a triage session's agents report, for agents only. Not a member of the board: a board living in a session is out
 * of reach of the sessions beside it, and which session may report on an issue is its batch's to say, not a role's.
 * Answers whether the verdict was taken (`false`: the issue closed meanwhile, or a person decided on it).
 */
export const TriageReports = issueCrunchPlugin.remote("triage-reports", {
	version: 1,
	params: { board: BoardId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { report: method(Report, bool()) },
});

/** What version 1 of `CodingReports` takes. A shipped version stays as it is. */
const CodingReportV1 = obj({ issue: int({ min: 1 }), ...OUTCOME });

/**
 * What an agent reports about the issue it builds; its fields are its tool's parameters too. `answers`: what it did about
 * each thing its pull request came back for.
 */
export const CODE_REPORT = { issue: int({ min: 1 }), ...OUTCOME, answers: opt(str({ max: 8_000 })) };
export const CodingReport = obj(CODE_REPORT);
export type CodingReport = Static<typeof CodingReport>;

export const CodingReportsV1 = issueCrunchPlugin.remote("coding-reports", {
	version: 1,
	params: { board: BoardId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { report: method(CodingReportV1, nul()) },
});

/**
 * Where a session that builds an issue reports, for agents only, and apart from the board for `TriageReports`' reason: which
 * session may report on an issue is its run's to say. Refused, in words for the agent, when the report lacks something or
 * GitHub does not bear it out.
 */
export const CodingReports = evolve(CodingReportsV1, (e) => e.args("report", CodingReport));

/** What a reviewer reports about the pull request it was given; its fields are its tool's parameters too. */
export const REVIEW_REPORT = { pull: int({ min: 1 }), ...REVIEWED };
export const PullReview = obj(REVIEW_REPORT);
export type PullReview = Static<typeof PullReview>;

/**
 * Where a review session's agents report, for agents only, and apart from the board as the two above are. Refused, in words
 * for the reviewer, when its report lacks something, or when the pull request is at another commit by now.
 */
export const ReviewReports = issueCrunchPlugin.remote("review-reports", {
	version: 1,
	params: { board: BoardId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { report: method(PullReview, nul()) },
});

/** What a board's `read` gives: all that is known of it, for the agents' tools that read one. */
export const BoardNow = obj({
	repo: str(),
	snapshot: nullable(Snapshot),
	freshness: Freshness,
	triaged: arr(Triaged),
	frozen: bool(),
	runs: arr(Run),
	queue: Queue,
	heads: arr(Head),
	reviews: arr(Review),
	rounds: arr(Rounds),
	merges: arr(Merge),
	remains: arr(Remains),
	merged: arr(Merged),
});
export type BoardNow = Static<typeof BoardNow>;

/**
 * The board for its own coordinator, for agents only, and apart from the board for `TriageReports`' reason: one that lives in
 * a session is out of reach of the coordinator beside that. Refused to every other session.
 */
export const CoordinatorReads = issueCrunchPlugin.remote("coordinator-reads", {
	version: 1,
	params: { board: BoardId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { now: method(obj({}), BoardNow) },
});
