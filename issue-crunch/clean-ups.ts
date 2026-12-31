// The life of a clean-up, one run's folder, branch and sessions being removed, as a state machine: what each event makes of it,
// which it ignores, and when the board looks by itself. Pure: the store (`remains-store.ts`) writes what it answers, and the loop
// (`remains-loop.ts`) does what is due. Whether anything may go at all is `keep-rules.ts`'s to say.
import type { EpochMs, PersonId } from "@earendil-works/pi-roam/v1";
import { MERGED_FOR_MS, type PullOver, type Why } from "./keep-rules.ts";
import { RETURNABLE, type RunState } from "./runs.ts";

/**
 * `idle`: nothing goes on, and `why` says what kept it, if anyone looked. `asked`: a person wants another look. `pressed`: a person
 * pressed Throw away, and nothing was done yet. Then the way out, each stored before it is begun: `removing` the worktree, the
 * `branch`, the `sessions`; after that the run is forgotten. `told`: it is, and only the word that its branch stays is left, for a day.
 */
export const CLEAN_STAGES = ["idle", "asked", "pressed", "removing", "branch", "sessions", "told"] as const;
export type CleanStage = (typeof CLEAN_STAGES)[number];

/**
 * What a person pressed Throw away on: the commit and the print of all they were shown (`printOf`), when that was looked at, and
 * when they pressed.
 */
export type Press = {
	readonly commit: string;
	readonly print: string;
	readonly lookedAt: EpochMs;
	readonly at: EpochMs;
};

/**
 * A clean-up. `mark` names one try, so what an older one still does is ignored. `by`: whose rights it runs on (`""`: those of the
 * run's own people). `reported`: the pull request its agent reported last (0: none). `pull`: what GitHub said once that was not
 * open any more. `checkedAt`: when the board last looked (0: never). `press`: `null` for one the board does by itself. `commit`:
 * what the branch must be at to be deleted (`""`: it stays). `cut`: a removal was cut short in the worktree, which still lacks
 * files: no agent goes on in it.
 */
export type CleanUp = {
	readonly mark: string;
	readonly stage: CleanStage;
	readonly by: PersonId;
	readonly reported: number;
	readonly pull: PullOver | null;
	readonly why: Why[];
	readonly checkedAt: EpochMs;
	readonly press: Press | null;
	readonly commit: string;
	readonly cut: boolean;
};

export type CleanEvent =
	/** Its agent reported pull request `reported`, or the run begins anew (0). */
	| { readonly kind: "reported"; readonly reported: number }
	/** Something goes on in the run again: whatever was found of it is out of date. */
	| { readonly kind: "resumed"; readonly mark: string }
	/** GitHub was asked about pull request `number`; `null`: that is open again. */
	| { readonly kind: "pull"; readonly number: number; readonly pull: PullOver | null }
	/** A person wants another look. */
	| { readonly kind: "ask"; readonly by: PersonId; readonly mark: string }
	/** A person presses Throw away. */
	| { readonly kind: "press"; readonly by: PersonId; readonly mark: string; readonly press: Press }
	/** It was looked at, and stays. */
	| { readonly kind: "kept"; readonly mark: string; readonly why: Why[] }
	/** Nothing speaks against it: its worktree, at `commit`, goes next. */
	| { readonly kind: "removing"; readonly mark: string; readonly commit: string }
	/** Its folder is gone. */
	| { readonly kind: "removed"; readonly mark: string }
	/** Its branch is gone, or stays for good. */
	| { readonly kind: "unbranched"; readonly mark: string }
	/** It could not go on from where it is. */
	| { readonly kind: "stuck"; readonly mark: string; readonly why: Why[] };

const NEVER = 0 as EpochMs;
const NOBODY = "" as PersonId;

export const NEW_CLEAN_UP: CleanUp = {
	mark: "",
	stage: "idle",
	by: NOBODY,
	reported: 0,
	pull: null,
	why: [],
	checkedAt: NEVER,
	press: null,
	commit: "",
	cut: false,
};

const UNDER_WAY: ReadonlySet<CleanStage> = new Set(["pressed", "removing", "branch", "sessions"]);

/** Whether something of the run is being removed, or is about to be: nothing may be started in it. */
export function isUnderWay({ stage }: Pick<CleanUp, "stage">): boolean {
	return UNDER_WAY.has(stage);
}

/** Whether a person may ask for another look: nothing is under way, or it can't go on by itself. */
export function mayAskAnew({ stage, why }: Pick<CleanUp, "stage" | "why">): boolean {
	return stage !== "told" && (!UNDER_WAY.has(stage) || why.length > 0);
}

/** What `event` makes of `clean` at `now`; `undefined`: it changes nothing. */
export function advanceCleanUp(clean: CleanUp, event: CleanEvent, now: EpochMs): CleanUp | undefined {
	const { stage } = clean;
	if (stage === "told") return undefined;
	if ("mark" in event && ["kept", "removing", "removed", "unbranched", "stuck"].includes(event.kind)) {
		if (event.mark !== clean.mark) return undefined;
	}
	switch (event.kind) {
		case "reported":
			return { ...clean, reported: event.reported, pull: null };
		case "resumed":
			return { ...NEW_CLEAN_UP, reported: clean.reported, cut: clean.cut, mark: event.mark };
		case "pull":
			// The answer may be about the one its agent reported before this.
			if (event.number !== clean.reported) return undefined;
			// A merge is for good, and once something is removed nothing changes that.
			if (clean.pull?.merged === true || isUnderWay(clean)) return undefined;
			// What was found before said something else of it.
			return { ...clean, pull: event.pull, why: [], checkedAt: NEVER };
		case "ask": {
			if (!mayAskAnew(clean)) return undefined;
			const { by, mark } = event;
			if (!isUnderWay(clean)) return { ...clean, by, mark, press: null, commit: "", why: [], stage: "asked" };
			// A press counted for whoever pressed: another person who only wants a look deletes no branch with it.
			const isTheirs = clean.press === null || clean.by === by;
			return { ...clean, by, mark, why: [], ...(isTheirs ? {} : { press: null, commit: "" }) };
		}
		case "press": {
			// Of one that was cut short it is not known what is left: that is looked at first.
			if (isUnderWay(clean)) return undefined;
			const { by, mark, press } = event;
			return { ...clean, by, mark, press, why: [], commit: "", stage: "pressed" };
		}
		case "kept": {
			const cut = event.why.some(({ kind }) => kind === "partly");
			return { ...clean, stage: "idle", by: NOBODY, press: null, commit: "", why: event.why, checkedAt: now, cut };
		}
		case "removing":
			if (stage === "branch" || stage === "sessions") return undefined;
			return { ...clean, stage: "removing", commit: event.commit, why: [] };
		case "removed":
			return stage === "removing" ? { ...clean, stage: "branch", why: [] } : undefined;
		case "unbranched":
			return stage === "branch" ? { ...clean, stage: "sessions", why: [] } : undefined;
		case "stuck":
			// Nothing was done for a press yet: `kept` ends that.
			return isUnderWay(clean) && stage !== "pressed" ? { ...clean, why: event.why, checkedAt: now } : undefined;
	}
}

/** Whether nothing goes on in `run`, by what the store knows: its session was stopped if it had to be, and it is not queued. */
export function isAtRest({ stage, halt }: Pick<RunState, "stage" | "halt">): boolean {
	return RETURNABLE.has(stage) && !halt;
}

/** How often the board looks again by itself at what it keeps. */
const AGAIN_MS = 24 * 60 * 60_000;

/** After a look that could not be made, or while an agent was still at work: that is over soon. */
const SOON_MS = 60 * 60_000;

/** A press older than this is not carried out: after a long outage the person looks again. */
export const PRESS_LATE_MS = 10 * 60_000;

/** How long what a person was shown is good for a press. */
export const LOOK_GOOD_MS = 10 * 60_000;

/** Whether a look from `lookedAt` is good for a press at `now`. */
export function isGoodLook(lookedAt: number, now: number): boolean {
	return lookedAt <= now && now - lookedAt <= LOOK_GOOD_MS;
}

/**
 * When the board looks at a clean-up next, or goes on with it (`Infinity`: when a person says so). `over`: nothing more is to come
 * of its run, as its issue is closed or the board let go of it.
 */
export function dueAt({ stage, pull, checkedAt, why }: CleanUp, over: boolean): number {
	if (stage === "asked") return 0;
	if (stage === "told") return checkedAt + AGAIN_MS;
	const failed = why.some(({ kind }) => kind === "machine" || kind === "busy");
	const again = checkedAt === 0 ? 0 : checkedAt + (failed ? SOON_MS : AGAIN_MS);
	// Cut short by a restart it goes on at once; one that could not go on waits.
	if (isUnderWay({ stage })) return why.length === 0 ? 0 : again;
	if (pull === null) return over ? again : Number.POSITIVE_INFINITY;
	return pull.merged ? Math.max(again, pull.at + MERGED_FOR_MS) : again;
}
