// The life of a run, one issue being built by an agent, as a state machine: what each event makes of it, and which events it
// ignores. Pure: the store (`coding-store.ts`) writes what it answers, in the transaction that read the run, so nothing else
// decides a stage.
import type { EpochMs, PersonId, SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { CodeReport, Trouble } from "./contract.ts";

/**
 * `queued` for a free slot; `preparing` its worktree and session; `working`; `waiting` for a person's answer; `pr`: its pull
 * request is open; or it ended without one: `failed`, `stalled` (its session stopped and said nothing) or `stopped`.
 */
export const RUN_STAGES = ["queued", "preparing", "working", "waiting", "pr", "failed", "stalled", "stopped"] as const;
export type Stage = (typeof RUN_STAGES)[number];

/** The stages in which a run is under way: triage leaves its issue alone, and it can't be queued again. */
export const ACTIVE: ReadonlySet<Stage> = new Set(["queued", "preparing", "working", "waiting"]);

/** The stages that take one of a board's slots. */
export const IN_SLOT: ReadonlySet<Stage> = new Set(["preparing", "working"]);

/**
 * The stages at rest, in which nothing goes on and no answer is waited for: its pull request can come back to it, and what it has
 * on the machine may be removed.
 */
export const RETURNABLE: ReadonlySet<Stage> = new Set(["pr", "failed", "stalled", "stopped"]);

/** The steps that can fail a run. `queuer`, `setter`: that person may not use the machine any more. */
export const TROUBLES = [
	"project",
	"queuer",
	"setter",
	"machine",
	"clone",
	"insideClone",
	"fetch",
	"base",
	"folderTaken",
	"branchTaken",
	"otherBoard",
	"unregistered",
	"halfMade",
	"gitLocked",
	"worktree",
	"setup",
	"setupSlow",
	"model",
	"session",
	"agent",
] as const;

/** Why an issue left the queue by itself. */
export const LEFT_WHY = ["closed", "blocked", "pull", "merged", "notReady", "base"] as const;
export type LeftWhy = (typeof LEFT_WHY)[number];

/**
 * How far a run got with its worktree. `claimed`: nothing was at its folder or branch, and it set out to make them. `made`:
 * git finished it. `ready`: the setup script did too. It says what the run did, never what is on the machine now: that is
 * asked of git there each time (`whose.ts`).
 */
export type Tree = "none" | "claimed" | "made" | "ready";

/**
 * A run. `place`: its order in the queue, the lowest first. `by`: who queued or answered it last. `turn`: names one start, so
 * what an older one still does is ignored. `resume`: it goes on in its session with `answer`, until that was given: a
 * person's, or what its pull request came back for (`isReturn`). `halt`: its session must be stopped before anything else. `quiet`: its session was seen at rest since the run left `working`, so if that is busy again
 * someone is talking to it. `epic`: its issue's epic (0: none). `worked`: an agent was at work in its worktree.
 */
export type RunState = {
	readonly stage: Stage;
	readonly since: EpochMs;
	readonly place: number;
	readonly by: PersonId;
	readonly turn: string;
	readonly resume: boolean;
	readonly answer: string;
	readonly halt: boolean;
	readonly quiet: boolean;
	readonly epic: number;
	readonly base: string;
	readonly branch: string;
	readonly machine: MachineId;
	readonly repository: string;
	readonly worktree: string;
	readonly tree: Tree;
	readonly worked: boolean;
	readonly session: SessionId;
	readonly remindedAt: EpochMs;
	readonly retriedAt: EpochMs;
	readonly report: CodeReport | null;
	readonly trouble: Trouble | null;
};

/** Where a run starts: what `begin` takes from the board's workplace and GitHub. */
export type Plan = Pick<RunState, "epic" | "base" | "branch" | "machine" | "repository" | "worktree">;

export type RunEvent =
	/** A person queues the issue. */
	| { readonly kind: "queue"; readonly by: PersonId; readonly place: number }
	/** A person answers its agent. */
	| { readonly kind: "answer"; readonly by: PersonId; readonly answer: string; readonly place: number }
	/** Its pull request, which `report` told of and which goes into `base`, comes back to it, with what to do (`answer`). */
	| {
			readonly kind: "return";
			readonly by: PersonId;
			readonly base: string;
			readonly report: CodeReport;
			readonly answer: string;
			readonly place: number;
	  }
	/** A person moves it in the queue. */
	| { readonly kind: "move"; readonly place: number }
	/** A person takes it from the queue, or GitHub shows that it can't start. */
	| { readonly kind: "leave" }
	/** A slot is free. */
	| { readonly kind: "begin"; readonly turn: string; readonly plan: Plan }
	/** Its worktree got further. `branch`: the one it is claimed on, when that is another than the plan's. */
	| { readonly kind: "tree"; readonly turn: string; readonly tree: Tree; readonly branch?: string }
	/** The session to go on in is gone: it gets another. */
	| { readonly kind: "lost"; readonly turn: string }
	/** Its session was made. */
	| { readonly kind: "opened"; readonly turn: string; readonly session: SessionId }
	/** Its session was told what to do. */
	| { readonly kind: "told"; readonly turn: string }
	/** Preparing it failed. */
	| { readonly kind: "unprepared"; readonly turn: string; readonly trouble: Trouble }
	/** Its session reported. */
	| { readonly kind: "report"; readonly session: SessionId; readonly report: CodeReport }
	/** Its session was told that its pull request goes into `base` now, which a person may have changed. */
	| { readonly kind: "rebased"; readonly session: SessionId; readonly base: string }
	| { readonly kind: "reminded" }
	/** Its session's run failed, and it was told to go on. */
	| { readonly kind: "retried" }
	/** Its session failed for good. */
	| { readonly kind: "failed"; readonly trouble: Trouble }
	/** Its session stopped and won't report. */
	| { readonly kind: "stalled" }
	/** Its session came to rest. */
	| { readonly kind: "rested" }
	/** Its session is busy, though nobody here told it anything. What it reported stays open. */
	| { readonly kind: "woke" }
	/** Its session rests again, and what it reported before is still open. */
	| { readonly kind: "unsettled" }
	/** A person ends it. */
	| { readonly kind: "stop" }
	/** Its session was stopped. */
	| { readonly kind: "halted" }
	/** Its issue closed. `atRest`: its agent was looked at and doesn't work. */
	| { readonly kind: "closed"; readonly atRest?: true };

const NEVER = 0 as EpochMs;
export const NO_SESSION = "" as SessionId;

/** A run nobody queued yet, for `queue` to begin with. */
const NEW = {
	stage: "stopped",
	since: NEVER,
	turn: "",
	resume: false,
	answer: "",
	halt: false,
	quiet: true,
	epic: 0,
	base: "",
	branch: "",
	machine: "" as MachineId,
	repository: "",
	worktree: "",
	tree: "none",
	worked: false,
	session: NO_SESSION,
	remindedAt: NEVER,
	retriedAt: NEVER,
	report: null,
	trouble: null,
} as const;

/** What `event` makes of `run` (`undefined`: the issue has none) at `now`; `"gone"`: nothing is left of it; `undefined`: it changes nothing. */
export function advance(run: RunState | undefined, event: RunEvent, now: EpochMs): RunState | "gone" | undefined {
	if (event.kind === "queue") {
		if (run !== undefined && ACTIVE.has(run.stage)) return undefined;
		const { by, place } = event;
		const old = run ?? { ...NEW, by, place };
		// Its answer is still on the way: the session that asked gets it.
		const { resume } = old;
		return {
			...old,
			stage: "queued",
			since: now,
			by,
			place,
			// An answer that no session was given yet goes to the next one, with the question.
			report: old.answer === "" ? null : old.report,
			// Else it gets a new session: never two at work in one worktree.
			halt: !resume && old.session !== "",
			trouble: null,
		};
	}
	if (run === undefined) return undefined;
	const to = (stage: Stage, more: Partial<RunState> = {}): RunState => ({ ...run, ...more, stage, since: now });
	const { stage } = run;
	const preparing = "turn" in event && stage === "preparing" && event.turn === run.turn;
	switch (event.kind) {
		case "answer": {
			const { by, answer, place } = event;
			return stage === "waiting" ? to("queued", { by, answer, place, resume: true }) : undefined;
		}
		case "return": {
			// A person's answer that its agent never got is not to be lost.
			if (!RETURNABLE.has(stage) || (run.answer !== "" && !isReturn(run))) return undefined;
			const { by, base, report, answer, place } = event;
			return to("queued", { by, base, report, answer, place, resume: true, trouble: null });
		}
		case "move":
			return stage === "queued" ? { ...run, place: event.place } : undefined;
		case "leave":
			if (stage !== "queued") return undefined;
			// Its question is still open, or its pull request.
			if (run.resume) return to(isReturn(run) ? "pr" : "waiting", { resume: false, answer: "" });
			// Its worktree stays its own.
			return run.tree === "none" && !run.halt ? "gone" : to("stopped", { answer: "" });
		case "begin":
			if (stage !== "queued" || run.halt) return undefined;
			return to("preparing", { turn: event.turn, ...(run.resume ? {} : begun(run, event.plan)) });
		case "tree":
			return preparing ? { ...run, tree: event.tree, branch: event.branch ?? run.branch } : undefined;
		case "lost":
			return preparing && run.resume ? { ...run, session: NO_SESSION } : undefined;
		case "opened":
			return preparing && run.session === "" ? { ...run, resume: false, session: event.session } : undefined;
		case "told":
			if (!preparing || run.session === "") return undefined;
			return to("working", { ...FRESH, resume: false, answer: "", worked: true });
		case "unprepared":
			return preparing ? to("failed", { trouble: event.trouble, quiet: true }) : undefined;
		case "report": {
			const { session, report } = event;
			if (!mayReport(run, session)) return undefined;
			const next = report.outcome === "pr" ? "pr" : report.outcome === "done" ? "stopped" : "waiting";
			const kept = report.outcome === "done" ? null : report;
			return to(next, { report: kept, trouble: null, quiet: false, ...NO_ANSWER });
		}
		case "rebased":
			return mayReport(run, event.session) ? { ...run, base: event.base } : undefined;
		case "reminded":
			return stage === "working" ? { ...run, remindedAt: now } : undefined;
		case "retried":
			return stage === "working" ? { ...run, retriedAt: now } : undefined;
		case "failed":
			return stage === "working" ? to("failed", { trouble: event.trouble, quiet: true }) : undefined;
		case "stalled":
			return stage === "working" ? to("stalled", { quiet: true }) : undefined;
		case "rested":
			return run.quiet ? undefined : { ...run, quiet: true };
		case "woke":
			return canWake(run) && run.quiet ? to("working", { ...FRESH, ...NO_ANSWER, report: run.report }) : undefined;
		case "unsettled":
			return stage === "working" && run.report !== null ? to("waiting", { quiet: true }) : undefined;
		case "stop":
			// A press on "Stop" that crossed the run's way back into the queue ends it all the same.
			if (stage === "pr" || stage === "stopped") return undefined;
			return to("stopped", { halt: run.session !== "", resume: false, answer: "" });
		case "halted":
			return run.halt ? { ...run, halt: false } : undefined;
		case "closed":
			// An agent at work is never cut off: the run goes once it rests.
			if ((IN_SLOT.has(stage) && event.atRest !== true) || run.halt) return undefined;
			// What it has on the machine must not be forgotten: it stays known until that is gone (`clean-ups.ts`).
			if (run.tree === "none") return "gone";
			if (stage === "stopped") return undefined;
			return to("stopped", { ...NO_ANSWER, trouble: null, report: isReturn(run) ? run.report : null });
	}
}

/** Whether what `run` goes on with is its own pull request that came back, not a person's answer to a question. */
export function isReturn({ report }: { readonly report: Pick<CodeReport, "outcome"> | null }): boolean {
	return report?.outcome === "pr";
}

/**
 * Whether `run` failed with a person's answer that its agent never got: queued again it is delivered, and nothing else may
 * take its place.
 */
export function holdsAnswer({
	stage,
	report,
}: {
	readonly stage: Stage;
	readonly report: Pick<CodeReport, "outcome"> | null;
}): boolean {
	return stage === "failed" && report !== null && !isReturn({ report });
}

/** Whether session `session` may report on `run`: it is the run's own, at work or at rest since, and no person ended it. */
export function mayReport({ stage, session }: Pick<RunState, "stage" | "session">, by: SessionId): boolean {
	return by !== "" && session === by && stage !== "queued" && stage !== "stopped";
}

/** Whether `run` counts as working again when someone talks to its session. */
export function canWake({ stage, session }: Pick<RunState, "stage" | "session">): boolean {
	return session !== "" && (stage === "waiting" || stage === "failed" || stage === "stalled");
}

/** No answer is on its way: it was given, or its session went on without it. */
const NO_ANSWER = { resume: false, answer: "" } as const;

/** What a run that starts working has behind it: nothing. */
const FRESH = { report: null, trouble: null, quiet: false, remindedAt: NEVER, retriedAt: NEVER } as const;

/**
 * What a start with a new session takes from `plan`. A run that has a worktree goes on in that, on its own machine and from its
 * own clone, wherever new ones go now: else that folder would be forgotten.
 */
function begun(run: RunState, plan: Plan): Partial<RunState> {
	const session = NO_SESSION;
	if (run.tree !== "none") return { session, epic: plan.epic, base: plan.base };
	return { ...plan, session, worked: false };
}
