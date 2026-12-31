// The tables version 0.6.0 of the plugin added, as it and those up to 0.6.3 shipped them, copied and never changed: how far each
// clean-up is, the runs a board let go of, and the sessions that worked for a run. Their shapes are written out here, not imported,
// so a stored shape edited in place fails `version-6.test.ts`. The other tables did not change since 0.5.0: `version-1.ts` to
// `version-5.ts` have them.
import {
	arr,
	bool,
	defineFacet,
	int,
	json,
	method,
	nullable,
	obj,
	type PersonId,
	type SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { BoardId } from "../contract.ts";
import { issueCrunchPlugin } from "../plugin.ts";

const OF = { board: str<BoardId>(), issue: int(), orphan: str() };

const ORPHAN = {
	...OF,
	repo: str(),
	by: str<PersonId>(),
	setter: str<PersonId>(),
	machine: str(),
	repository: str(),
	worktree: str(),
	branch: str(),
	worked: bool(),
};
const Orphans = issueCrunchPlugin.table("orphan-runs", {
	version: 1,
	columns: ORPHAN,
	key: ["board", "issue", "orphan"],
});

const CLEAN = {
	...OF,
	mark: str(),
	stage: str(),
	by: str<PersonId>(),
	reported: int(),
	checkedAt: int(),
	commit: str(),
	cut: bool(),
};
const TOLD = {
	pull: nullable(obj({ number: int(), merged: bool(), head: str(), branch: str(), at: int() })),
	why: arr(obj({ kind: str(), count: int(), names: arr(str()), detail: str() })),
	press: nullable(obj({ commit: str(), print: str(), lookedAt: int(), at: int() })),
};
const CleanUps = issueCrunchPlugin.table("clean-ups", {
	version: 1,
	columns: {
		...CLEAN,
		pull: json(TOLD.pull, { version: 1 }),
		why: json(TOLD.why, { version: 1 }),
		press: json(TOLD.press, { version: 1 }),
	},
	key: ["board", "issue", "orphan"],
});

const RUN_SESSION = { ...OF, session: str<SessionId>() };
const RunSessions = issueCrunchPlugin.table("run-sessions", {
	version: 1,
	columns: RUN_SESSION,
	key: ["board", "issue", "orphan", "session"],
});

/** The coding agents' store object of 0.6.0 by its own name, so its tables are the shipped ones, with one write for a test. */
export const CodingV6 = issueCrunchPlugin.local("coding", {
	version: 3,
	params: {},
	members: {
		put: method(
			obj({ orphans: arr(obj(ORPHAN)), cleanUps: arr(obj({ ...CLEAN, ...TOLD })), sessions: arr(obj(RUN_SESSION)) }),
		),
	},
});

export const versionSix = defineFacet((host) => {
	host.serve(CodingV6, (_params, self) => {
		const [orphans, cleanUps, sessions] = [self.table(Orphans), self.table(CleanUps), self.table(RunSessions)];
		return {
			put: (rows, ctx) =>
				self.tx(async (tx) => {
					for (const row of rows.orphans) tx.put(orphans, row);
					for (const row of rows.cleanUps) tx.put(cleanUps, row);
					for (const row of rows.sessions) tx.put(sessions, row);
					return null;
				}, ctx),
		};
	});
});
