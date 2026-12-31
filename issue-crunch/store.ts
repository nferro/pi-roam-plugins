// The boards' store: each board's repository and how fresh it is, and what GitHub last said of it, kept so a board shows
// at once after a restart. Server code of this plugin only: it checks no caller (the things layer admits them).
import {
	arr,
	bool,
	EpochMs,
	epochNow,
	epochOf,
	eq,
	type FacetHost,
	int,
	json,
	method,
	nullable,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { BoardId, Freshness, Head, Problem, Snapshot } from "./contract.ts";
import type { MergeState } from "./merge-rules.ts";
import { issueCrunchPlugin } from "./plugin.ts";

/** A board as the looks' loop reads it. */
export const BoardRow = obj({ board: BoardId, repo: str(), freshness: Freshness });
export type BoardRow = Static<typeof BoardRow>;

/** What the newest look at `repo` found of its open pull requests beside the snapshot. `since`: when that look began. */
export const HeadsRow = obj({ board: BoardId, repo: str(), since: EpochMs, whole: bool(), heads: arr(Head) });
export type HeadsRow = Static<typeof HeadsRow>;

/** Every board's row and snapshot, and every write. */
export const BoardStore = issueCrunchPlugin.local("store", {
	version: 3,
	params: {},
	members: {
		boards: queries(BoardRow, { all: obj({}), one: obj({ board: BoardId }) }),
		snapshots: queries(Snapshot, { one: obj({ board: BoardId }) }),
		heads: queries(HeadsRow, { all: obj({}), one: obj({ board: BoardId }) }),
		/** Whether `board`'s default branch is frozen; no row: nobody ever said so, and it isn't. */
		freezes: queries(bool(), { one: obj({ board: BoardId }) }),
		freeze: method(obj({ board: BoardId, frozen: bool() })),
		/** Names `board`'s repository (`""`: none yet) and asks for a look; another one's snapshot and freeze go. */
		name: method(obj({ board: BoardId, repo: str() })),
		/** Asks for a look at `board` now. */
		ask: method(obj({ board: BoardId })),
		/**
		 * Records a look at `repo`, begun at `since`, that ended: what it found (`null`: nothing, for `problem`), and of its
		 * open pull requests `heads`, `whole` when those are all. Ignored once the board names another. `asked`: the ask it
		 * answered; one that came during the look is still due after it.
		 */
		looked: method(
			obj({
				board: BoardId,
				repo: str(),
				asked: EpochMs,
				since: EpochMs,
				found: nullable(obj({ snapshot: Snapshot, heads: arr(Head), whole: bool() })),
				problem: Problem,
			}),
		),
		/** Removes a board's rows. Safe to repeat. */
		clear: method(obj({ board: BoardId })),
	},
});

const NEVER = 0 as EpochMs;

/** One row per board. */
const Boards = issueCrunchPlugin.table("boards", {
	version: 1,
	columns: { board: BoardId, repo: str(), asked: EpochMs, checked: EpochMs, problem: str<Problem>() },
	key: ["board"],
});

/** What GitHub last said, per board: a table of its own, so a look that found nothing new wakes nobody reading it. */
const Snapshots = issueCrunchPlugin.table("snapshots", {
	version: 1,
	columns: { board: BoardId, snapshot: json(Snapshot, { version: 1 }) },
	key: ["board"],
});

/** Whether a board's default branch is frozen: a table of its own, as the boards' keeps the shape version 0.1.0 gave it. */
const Freezes = issueCrunchPlugin.table("freezes", {
	version: 1,
	columns: { board: BoardId, frozen: bool() },
	key: ["board"],
});

/**
 * What a look found of the open pull requests that the snapshot has no place for, written with it: a table of its own, as
 * the snapshots' keeps the shape version 0.1.0 gave it.
 */
const Heads = issueCrunchPlugin.table("pull-heads", {
	version: 1,
	columns: {
		board: BoardId,
		repo: str(),
		since: EpochMs,
		whole: bool(),
		heads: json(
			arr(obj({ pull: int(), head: str(), merge: str<MergeState>(), skipped: arr(str()), unclear: bool() })),
			{ version: 1 },
		),
	},
	key: ["board"],
});

/** Now, but later than each of `times`: an ask in the millisecond a look ended, or of another ask, is one of its own. */
function after(...times: readonly EpochMs[]): EpochMs {
	return epochOf(Math.max(epochNow(), ...times.map((time) => time + 1)));
}

/** Serves `BoardStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(BoardStore, (_params, self) => {
		const boards = self.table(Boards);
		const snapshots = self.table(Snapshots);
		const freezes = self.table(Freezes);
		const heads = self.table(Heads);
		return {
			boards: self.queries(
				boards,
				{
					map: ({ board, repo, asked, checked, problem }) => ({
						board,
						repo,
						freshness: { asked, checked, problem },
					}),
					reads: ["board", "repo", "asked", "checked", "problem"],
				},
				{
					// The key's order: a Pi has a few boards.
					all: (_args: Record<never, never>) => query(Boards).orderBy((row) => row.board),
					one: ({ board }: { board: BoardId }) => query(Boards).where((row) => eq(row.board, board)),
				},
			),
			snapshots: self.queries(
				snapshots,
				{ map: ({ snapshot }) => snapshot, reads: ["snapshot"] },
				{ one: ({ board }: { board: BoardId }) => query(Snapshots).where((row) => eq(row.board, board)) },
			),
			freezes: self.queries(
				freezes,
				{ map: ({ frozen }) => frozen, reads: ["frozen"] },
				{ one: ({ board }: { board: BoardId }) => query(Freezes).where((row) => eq(row.board, board)) },
			),
			heads: self.queries(
				heads,
				{ map: (row) => row },
				{
					// The key, both.
					all: (_args: Record<never, never>) => query(Heads).orderBy((row) => row.board),
					one: ({ board }: { board: BoardId }) => query(Heads).where((row) => eq(row.board, board)),
				},
			),
			freeze: ({ board, frozen }, ctx) =>
				self.tx(async (tx) => {
					// A board being removed gets no row that would outlive it.
					if ((await tx.get(boards, { board })) !== undefined) tx.put(freezes, { board, frozen });
					return null;
				}, ctx),
			name: ({ board, repo }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(boards, { board });
					if (row !== undefined && row.repo === repo) {
						tx.update(boards, { board }, { asked: after(row.asked, row.checked) });
						return null;
					}
					tx.put(boards, { board, repo, asked: epochNow(), checked: NEVER, problem: "none" });
					tx.delete(snapshots, { board });
					tx.delete(freezes, { board });
					tx.delete(heads, { board });
					return null;
				}, ctx),
			ask: ({ board }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(boards, { board });
					if (row !== undefined) tx.update(boards, { board }, { asked: after(row.asked, row.checked) });
					return null;
				}, ctx),
			looked: ({ board, repo, asked, since, found, problem }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(boards, { board });
					if (row === undefined || row.repo !== repo) return null;
					const before = (await tx.get(snapshots, { board }))?.snapshot;
					const checked = epochNow();
					// Asked again meanwhile: what this look found may be older than what was asked about.
					const next = row.asked === asked ? row.asked : after(row.asked, checked);
					tx.update(boards, { board }, { asked: next, checked, problem });
					if (found === null) return null;
					const { snapshot } = found;
					if (JSON.stringify(snapshot) !== JSON.stringify(before)) tx.put(snapshots, { board, snapshot });
					tx.put(heads, { board, repo, since, whole: found.whole, heads: found.heads });
					return null;
				}, ctx),
			clear: ({ board }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(boards, { board });
					tx.delete(snapshots, { board });
					tx.delete(freezes, { board });
					tx.delete(heads, { board });
					return null;
				}, ctx),
		};
	});
}
