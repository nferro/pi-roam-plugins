// The clean-ups' part of the coding agents' store (`coding-store.ts` serves it): how far each run's is, the runs that a board let
// go of while something of them was on a machine, and every session that worked for a run. Tables of their own, but one object with
// the runs: from the moment something is removed nothing may start in it, and that is decided in one transaction. A run is
// forgotten only by `forgetRemains`, once nothing of it is left. Server code of this plugin only.
import {
	and,
	arr,
	bool,
	type EpochMs,
	epochNow,
	eq,
	forbidden,
	int,
	json,
	method,
	nullable,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type Schema,
	SessionId,
	type Static,
	type StoreSelf,
	str,
	type Tx,
	unknown,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	advanceCleanUp,
	type CleanEvent,
	type CleanStage,
	type CleanUp,
	isAtRest,
	isUnderWay,
	mayAskAnew,
	NEW_CLEAN_UP,
	type Press,
} from "./clean-ups.ts";
import { BoardId } from "./contract.ts";
import type { Why, WhyKind } from "./keep-rules.ts";
import { messages } from "./messages.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import type { OfRemains, Orphan } from "./remains.ts";
import { IN_SLOT, RETURNABLE, type RunState } from "./runs.ts";

export type CleanUpRow = OfRemains & CleanUp;

/** Rows of one Pi, read at most this many at a time: more than runs, or the sessions of one, come to. */
export const REMAINS_MAX = 1_000;

/** Values that only this plugin's server code makes, typed there: nothing of them comes over a wire. */
const ofServer = <T>() => unknown() as Schema<T>;

const OF = { board: BoardId, issue: int(), orphan: str() };

/** What came of a step. */
const Stepped = oneOf("done", "overtaken", "busy");
export type Stepped = Static<typeof Stepped>;

/** The clean-ups' members of the store. */
export const REMAINS_MEMBERS = {
	orphans: queries(ofServer<Orphan>(), { all: obj({}), ofBoard: obj({ board: BoardId }) }),
	cleanUps: queries(ofServer<CleanUpRow>(), { all: obj({}), ofBoard: obj({ board: BoardId }) }),
	runSessions: queries(ofServer<SessionId>(), { ofRun: obj(OF) }),
	/** A person wants something they were shown looked at again, or removed; refused with why when that can't be now. */
	askCleanUp: method(
		obj({
			...OF,
			by: PersonId,
			press: nullable(obj({ commit: str(), print: str(), lookedAt: ofServer<EpochMs>() })),
		}),
	),
	/**
	 * Any other event of a clean-up. `overtaken`: it changed nothing, as another try took over. `busy`: a worktree goes only while
	 * its run is at rest, and no other board has an agent at work on its branch.
	 */
	cleanUpStep: method(obj({ ...OF, event: ofServer<CleanEvent>() }), Stepped),
	/** Forgets a run of which nothing is left: `mark` is the clean-up's that found so. Answers as `cleanUpStep` does. */
	forgetRemains: method(obj({ ...OF, mark: str() }), Stepped),
	/**
	 * Forgets a run whose folder is removed and whose branch stays, and keeps `why` for a person to read. That is no run any more:
	 * its issue can start afresh. Answers as `cleanUpStep` does.
	 */
	letBranchStay: method(obj({ ...OF, mark: str(), why: ofServer<Why[]>() }), Stepped),
	/** Drops such a word, once a person read it or a day later; refused for anything else. */
	dismissRemains: method(obj(OF)),
	/** Forgets a run at rest for a person, whatever is left of it; refused while something of it is being removed. */
	giveUp: method(obj(OF)),
};

/** One row per run that a board let go of while it had something on a machine, until that is gone. */
const Orphans = issueCrunchPlugin.table("orphan-runs", {
	version: 1,
	columns: {
		...OF,
		repo: str(),
		by: PersonId,
		setter: PersonId,
		machine: str<MachineId>(),
		repository: str(),
		worktree: str(),
		branch: str(),
		worked: bool(),
	},
	key: ["board", "issue", "orphan"],
});

/** One row per run that reported a pull request, or whose folder was looked at. */
const CleanUps = issueCrunchPlugin.table("clean-ups", {
	version: 1,
	columns: {
		...OF,
		mark: str(),
		stage: str<CleanStage>(),
		by: PersonId,
		reported: int(),
		pull: json(nullable(obj({ number: int(), merged: bool(), head: str(), branch: str(), at: int<EpochMs>() })), {
			version: 1,
		}),
		why: json(arr(obj({ kind: str<WhyKind>(), count: int(), names: arr(str()), detail: str() })), { version: 1 }),
		checkedAt: int<EpochMs>(),
		press: json(nullable(obj({ commit: str(), print: str(), lookedAt: int<EpochMs>(), at: int<EpochMs>() })), {
			version: 1,
		}),
		commit: str(),
		cut: bool(),
	},
	key: ["board", "issue", "orphan"],
});

/** One row per session that built or reviewed something for a run since version 0.6.0, to be archived with it. */
const RunSessions = issueCrunchPlugin.table("run-sessions", {
	version: 1,
	columns: { ...OF, session: SessionId },
	key: ["board", "issue", "orphan", "session"],
});

type RunRow = RunState & { readonly issue: number; readonly board: BoardId; readonly repo: string };

/** What the clean-ups need of the runs, in the same transaction. */
export type RunsOfRemains = {
	readonly run: (tx: Tx, board: BoardId, issue: number) => Promise<RunRow | undefined>;
	readonly allRuns: (tx: Tx) => Promise<readonly RunRow[]>;
	/** Deletes the run of an issue, and what else is kept about it. */
	readonly dropRun: (tx: Tx, board: BoardId, issue: number) => void;
	/** Remembers that GitHub says pull request `pull` was merged `at`. */
	readonly sawMerged: (tx: Tx, board: BoardId, pull: number, at: EpochMs) => Promise<void>;
};

/** Makes the clean-ups' members, in the store's factory. */
export function remainsMembers(self: StoreSelf<PiRoamPrincipal>, hand: RunsOfRemains) {
	const orphans = self.table(Orphans);
	const cleanUps = self.table(CleanUps);
	const sessions = self.table(RunSessions);
	const ofRun = ({ board, issue }: { readonly board: BoardId; readonly issue: number }): OfRemains => ({
		board,
		issue,
		orphan: "",
	});
	const keyOf = ({ board, issue, orphan }: OfRemains) => ({ board, issue, orphan });
	/** Writes what `event` makes of a clean-up, which begins with its first event; answers whether it changed anything. */
	const apply = async (tx: Tx, of: OfRemains, event: CleanEvent): Promise<boolean> => {
		const clean = (await tx.get(cleanUps, keyOf(of))) ?? NEW_CLEAN_UP;
		// A run from before version 0.6.0 has its pull request in its report alone.
		const run = of.orphan === "" ? await hand.run(tx, of.board, of.issue) : undefined;
		const reported = run?.report?.pull ?? clean.reported;
		const next = advanceCleanUp({ ...clean, reported }, event, epochNow());
		if (next === undefined) return false;
		tx.put(cleanUps, { ...next, ...keyOf(of) });
		// One that the board let go of may be of another repository.
		if (event.kind === "pull" && event.pull?.merged === true && of.orphan === "") {
			await hand.sawMerged(tx, of.board, event.pull.number, event.pull.at);
		}
		return true;
	};
	const theirSessions = ({ board, issue, orphan }: OfRemains) =>
		query(RunSessions).where((row) => and(eq(row.board, board), eq(row.issue, issue), eq(row.orphan, orphan)));
	const sessionsOf = async (tx: Tx, of: OfRemains): Promise<readonly SessionId[]> =>
		(await tx.page(sessions, theirSessions(of), REMAINS_MAX)).items.map(({ session }) => session);
	const drop = async (tx: Tx, of: OfRemains): Promise<void> => {
		for (const session of await sessionsOf(tx, of)) tx.delete(sessions, { ...keyOf(of), session });
		tx.delete(cleanUps, keyOf(of));
		tx.delete(orphans, keyOf(of));
	};
	/** The run that `of` names: the board's own, or one it let go of. */
	const find = async (tx: Tx, of: OfRemains) =>
		of.orphan === "" ? hand.run(tx, of.board, of.issue) : tx.get(orphans, keyOf(of));
	/** Whether what `of` names is there and nothing goes on in it, for the board as for the others on the same machine. */
	const isFree = async (tx: Tx, of: OfRemains): Promise<boolean> => {
		const mine = await find(tx, of);
		if (mine === undefined || ("tree" in mine && (mine.tree === "none" || !isAtRest(mine)))) return false;
		// The run itself is at rest, so it is none of these.
		return !(await hand.allRuns(tx)).some(
			(one) =>
				one.machine === mine.machine &&
				one.repo === mine.repo &&
				one.branch === mine.branch &&
				(IN_SLOT.has(one.stage) || one.halt),
		);
	};
	return {
		orphans: self.queries(
			orphans,
			{ map: (row): Orphan => row },
			{
				// The key's order, both.
				all: (_args: Record<never, never>) => query(Orphans).orderBy((row) => row.board),
				ofBoard: ({ board }: { board: BoardId }) =>
					query(Orphans)
						.where((row) => eq(row.board, board))
						.orderBy((row) => row.issue),
			},
		),
		cleanUps: self.queries(
			cleanUps,
			{ map: (row): CleanUpRow => row },
			{
				all: (_args: Record<never, never>) => query(CleanUps).orderBy((row) => row.board),
				ofBoard: ({ board }: { board: BoardId }) =>
					query(CleanUps)
						.where((row) => eq(row.board, board))
						.orderBy((row) => row.issue),
			},
		),
		runSessions: self.queries(
			sessions,
			{ map: ({ session }) => session, reads: ["session"] },
			{ ofRun: (of: OfRemains) => theirSessions(of) },
		),
		askCleanUp: ({ by, press, ...of }: OfRemains & { by: PersonId; press: Omit<Press, "at"> | null }, ctx: Ctx) =>
			self.tx(async (tx) => {
				const clean = (await tx.get(cleanUps, keyOf(of))) ?? NEW_CLEAN_UP;
				const mark = uuidv7();
				const event: CleanEvent =
					press === null
						? { kind: "ask", by, mark }
						: { kind: "press", by, mark, press: { ...press, at: epochNow() } };
				if (press !== null && isUnderWay(clean) && clean.why.length > 0) throw halfway(of);
				if (!mayAskAnew(clean) || !(await isFree(tx, of)) || !(await apply(tx, of, event))) {
					throw forbidden(`issue-crunch: what #${of.issue} left can't be removed or looked at now`, {
						message: messages.message("remainsBusy", of.issue),
					});
				}
				return null;
			}, ctx),
		cleanUpStep: ({ event, ...of }: OfRemains & { event: CleanEvent }, ctx: Ctx) =>
			self.tx(async (tx): Promise<Stepped> => {
				if ((await find(tx, of)) === undefined) return "overtaken";
				if (event.kind === "removing" && !(await isFree(tx, of))) return "busy";
				return (await apply(tx, of, event)) ? "done" : "overtaken";
			}, ctx),
		forgetRemains: ({ mark, ...of }: OfRemains & { mark: string }, ctx: Ctx) =>
			self.tx(async (tx): Promise<Stepped> => {
				const clean = (await tx.get(cleanUps, keyOf(of))) ?? NEW_CLEAN_UP;
				if (clean.mark !== mark) return "overtaken";
				// Once it is being removed nothing can have started in it.
				if (!isUnderWay(clean) && !(await isFree(tx, of))) return "busy";
				await drop(tx, of);
				if (of.orphan === "") hand.dropRun(tx, of.board, of.issue);
				return "done";
			}, ctx),
		letBranchStay: ({ mark, why, ...of }: OfRemains & { mark: string; why: Why[] }, ctx: Ctx) =>
			self.tx(async (tx): Promise<Stepped> => {
				const mine = await find(tx, of);
				const clean = await tx.get(cleanUps, keyOf(of));
				if (mine === undefined || clean === undefined || clean.mark !== mark || !isUnderWay(clean))
					return "overtaken";
				const { repo, by, machine, repository, worktree, branch, worked } = mine;
				await drop(tx, of);
				if (of.orphan === "") hand.dropRun(tx, of.board, of.issue);
				const word = { board: of.board, issue: of.issue, orphan: uuidv7() };
				tx.put(orphans, { ...word, repo, by, setter: by, machine, repository, worktree, branch, worked });
				const { reported } = clean;
				tx.put(cleanUps, { ...NEW_CLEAN_UP, ...word, reported, stage: "told", why, checkedAt: epochNow() });
				return "done";
			}, ctx),
		dismissRemains: (of: OfRemains, ctx: Ctx) =>
			self.tx(async (tx) => {
				if ((await tx.get(cleanUps, keyOf(of)))?.stage !== "told") {
					throw forbidden(`issue-crunch: what #${of.issue} left is more than a word`, {
						message: messages.message("remainsNone", of.issue),
					});
				}
				await drop(tx, of);
				return null;
			}, ctx),
		giveUp: (of: OfRemains, ctx: Ctx) =>
			self.tx(async (tx) => {
				const mine = await find(tx, of);
				const clean = (await tx.get(cleanUps, keyOf(of))) ?? NEW_CLEAN_UP;
				if (mine === undefined || ("tree" in mine && !isAtRest(mine)) || !mayAskAnew(clean)) {
					throw forbidden(`issue-crunch: what #${of.issue} left can't be forgotten now`, {
						message: messages.message("remainsBusy", of.issue),
					});
				}
				await drop(tx, of);
				if (of.orphan === "") hand.dropRun(tx, of.board, of.issue);
				return null;
			}, ctx),
		/** Not a member: what the runs' and the reviews' own members do to the clean-ups in their transactions. */
		hand: {
			/**
			 * What keeps an agent out of the worktree of `issue`: it is being removed, or that was cut short halfway, or left a
			 * worktree that lacks files (`remainsPartly`). By the key of what a person is told.
			 */
			shut: async (
				tx: Tx,
				of: { readonly board: BoardId; readonly issue: number },
			): Promise<"remainsGoing" | "remainsHalf" | "remainsPartly" | undefined> => {
				const clean = (await tx.get(cleanUps, ofRun(of))) ?? NEW_CLEAN_UP;
				if (isUnderWay(clean)) return clean.why.length > 0 ? "remainsHalf" : "remainsGoing";
				return clean.cut ? "remainsPartly" : undefined;
			},
			/** The run of `issue` went from `before` to `after`. `reported`: its pull request, when that is news (0: none). */
			followed: async (
				tx: Tx,
				of: { readonly board: BoardId; readonly issue: number },
				before: RunState | undefined,
				after: RunState,
				reported: number | undefined,
			): Promise<void> => {
				if (before?.session !== after.session) {
					for (const session of [before?.session ?? "", after.session]) {
						if (session !== "") tx.put(sessions, { ...ofRun(of), session: session as SessionId });
					}
				}
				const known = (await tx.get(cleanUps, ofRun(of))) !== undefined;
				if (known && before !== undefined && RETURNABLE.has(before.stage) && !RETURNABLE.has(after.stage)) {
					await apply(tx, ofRun(of), { kind: "resumed", mark: uuidv7() });
				}
				if (reported !== undefined && (known || reported !== 0)) {
					await apply(tx, ofRun(of), { kind: "reported", reported });
				}
			},
			/** `session` reviewed a pull request of `issue`. */
			reviewedBy: (tx: Tx, of: { readonly board: BoardId; readonly issue: number }, session: SessionId): void =>
				tx.put(sessions, { ...ofRun(of), session }),
			/** The run of `issue` is gone, with nothing on a machine. */
			drop: (tx: Tx, of: { readonly board: BoardId; readonly issue: number }) => drop(tx, ofRun(of)),
			/** The board lets go of `run`, which `setter` set the place of, but what it has on the machine stays known. */
			letGo: async (tx: Tx, run: RunRow, setter: PersonId): Promise<void> => {
				const old = ofRun(run);
				const of = { ...old, orphan: uuidv7() };
				const { repo, by, machine, repository, worktree, branch, worked } = run;
				tx.put(orphans, { ...of, repo, by, setter, machine, repository, worktree, branch, worked });
				const clean = (await tx.get(cleanUps, old)) ?? NEW_CLEAN_UP;
				tx.put(cleanUps, { ...clean, reported: run.report?.pull ?? clean.reported, ...of });
				for (const session of [run.session, ...(await sessionsOf(tx, old))]) {
					if (session !== "") tx.put(sessions, { ...of, session });
				}
				await drop(tx, old);
			},
			/** The board that let go of a run which has something at this folder, or on this branch. */
			holder: async (
				tx: Tx,
				{ machine, repository, worktree, branch }: Pick<Orphan, "machine" | "repository" | "worktree" | "branch">,
			): Promise<BoardId | undefined> => {
				for (const one of (await tx.page(orphans, query(Orphans), REMAINS_MAX)).items) {
					const isThere = one.worktree === worktree || (one.repository === repository && one.branch === branch);
					if (one.machine !== machine || !isThere) continue;
					// Of one that is only a word nothing is left that is the board's.
					if ((await tx.get(cleanUps, keyOf(one)))?.stage !== "told") return one.board;
				}
				return undefined;
			},
			/** Forgets all of a board that is gone. */
			clear: (tx: Tx, board: BoardId): void => {
				tx.deleteWhere(orphans, (row) => eq(row.board, board));
				tx.deleteWhere(cleanUps, (row) => eq(row.board, board));
				tx.deleteWhere(sessions, (row) => eq(row.board, board));
			},
		},
	};
}

/** The refusal of a press on what a removal that was cut short left. */
function halfway({ issue }: OfRemains) {
	return forbidden(`issue-crunch: a removal of what #${issue} left was cut short`, {
		message: messages.message("remainsHalf", issue),
	});
}

type Ctx = Parameters<StoreSelf<PiRoamPrincipal>["tx"]>[1];
