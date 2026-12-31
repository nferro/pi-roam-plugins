// Which session is a board's coordinator: one row per board, written before each step of making one, so that after a restart
// in the middle the next press goes on with the same session. Server code of this plugin only: it checks no caller.
import {
	bool,
	eq,
	type FacetHost,
	method,
	nullable,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { BoardId } from "./contract.ts";
import { issueCrunchPlugin } from "./plugin.ts";

/**
 * A board's coordinator, for the repository it was made for. `turn` names one making, and the session until it has its own name.
 * `by`: who pressed. `session`: `""` until it is made. `ready`: it has its rules and its first question. `old`: the one it takes
 * the place of, still to be archived (`""`: none).
 */
export const CoordinatorRow = obj({
	board: BoardId,
	repo: str(),
	turn: str(),
	by: PersonId,
	session: str<SessionId>(),
	ready: bool(),
	old: str<SessionId>(),
});
export type CoordinatorRow = Static<typeof CoordinatorRow>;

const OF_TURN = { board: BoardId, turn: str() };

export const CoordinatorStore = issueCrunchPlugin.local("coordinator", {
	version: 1,
	params: {},
	members: {
		coordinators: queries(CoordinatorRow, { one: obj({ board: BoardId }) }),
		/** Begins to make one, in place of what the board had. */
		begin: method(obj({ ...OF_TURN, repo: str(), by: PersonId, old: str<SessionId>() }), CoordinatorRow),
		/** The one it takes the place of is archived. */
		replaced: method(obj(OF_TURN)),
		/**
		 * Stores the session that was made. Answers the one that counts: that of the first who stored one for this turn, and none
		 * (`null`) once the board follows another repository, is gone, or began anew.
		 */
		opened: method(obj({ ...OF_TURN, session: SessionId }), nullable(SessionId)),
		/** It has its rules and its first question. */
		ready: method(obj(OF_TURN)),
		/** Forgets a board's coordinator, whose session stays as it is: it holds a person's conversation. Safe to repeat. */
		forget: method(obj({ board: BoardId })),
	},
});

const NO_SESSION = "" as SessionId;

/** One row per board that has a coordinator, or is about to. */
const Coordinators = issueCrunchPlugin.table("coordinators", {
	version: 1,
	columns: {
		board: BoardId,
		repo: str(),
		turn: str(),
		by: PersonId,
		session: str<SessionId>(),
		ready: bool(),
		old: str<SessionId>(),
	},
	key: ["board"],
});

/** Serves `CoordinatorStore` on `host`. */
export function serveCoordinatorStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CoordinatorStore, (_params, self) => {
		const coordinators = self.table(Coordinators);
		return {
			coordinators: self.queries(
				coordinators,
				{ map: (row): CoordinatorRow => row },
				{ one: ({ board }: { board: BoardId }) => query(Coordinators).where((row) => eq(row.board, board)) },
			),
			begin: (given, ctx) =>
				self.tx(async (tx) => {
					const row = { ...given, session: NO_SESSION, ready: false };
					tx.put(coordinators, row);
					return row;
				}, ctx),
			replaced: ({ board, turn }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(coordinators, { board });
					if (row?.turn === turn) tx.put(coordinators, { ...row, old: NO_SESSION });
					return null;
				}, ctx),
			opened: ({ board, turn, session }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(coordinators, { board });
					if (row?.turn !== turn) return null;
					if (row.session !== "") return row.session;
					tx.put(coordinators, { ...row, session });
					return session;
				}, ctx),
			ready: ({ board, turn }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(coordinators, { board });
					if (row?.turn === turn) tx.put(coordinators, { ...row, ready: true });
					return null;
				}, ctx),
			forget: ({ board }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(coordinators, { board });
					return null;
				}, ctx),
		};
	});
}
