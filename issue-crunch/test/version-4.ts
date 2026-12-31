// The tables versions 0.4.0 and 0.4.1 of the plugin added, as they shipped them, copied and never changed: the runs of coding
// agents, where they work, and the notes about issues that left a queue. Their shapes are written out here, not imported, so a
// stored shape edited in place fails `version-4.test.ts`. The other tables did not change since 0.3.0: `version-1.ts` to
// `version-3.ts` have them.
import {
	arr,
	bool,
	defineFacet,
	int,
	json,
	method,
	nullable,
	obj,
	opt,
	type PersonId,
	type SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import type { BoardId } from "../contract.ts";
import { issueCrunchPlugin } from "../plugin.ts";

const Workplace = obj({
	machine: str(),
	repository: str(),
	worktrees: str(),
	atOnce: int(),
	setup: str(),
	checks: str(),
	notes: str(),
	model: nullable(obj({ provider: str(), model: str(), thinking: str() })),
});
const Report = nullable(
	obj({
		outcome: str(),
		pull: opt(int()),
		checked: opt(str()),
		toCheck: opt(str()),
		blocker: opt(str()),
		question: opt(str()),
		options: opt(arr(str())),
		pick: opt(str()),
		evidence: opt(str()),
	}),
);
const Trouble = nullable(obj({ step: str(), detail: str() }));

const RUN = {
	board: str<BoardId>(),
	issue: int(),
	repo: str(),
	stage: str(),
	since: int(),
	place: int(),
	by: str<PersonId>(),
	turn: str(),
	resume: bool(),
	answer: str(),
	halt: bool(),
	quiet: bool(),
	epic: int(),
	base: str(),
	branch: str(),
	machine: str(),
	repository: str(),
	worktree: str(),
	tree: str(),
	worked: bool(),
	session: str<SessionId>(),
	remindedAt: int(),
	retriedAt: int(),
};
const Runs = issueCrunchPlugin.table("coding-runs", {
	version: 1,
	columns: { ...RUN, report: json(Report, { version: 1 }), trouble: json(Trouble, { version: 1 }) },
	key: ["board", "issue"],
	indexes: { by_place: ["board", "place", "issue"] },
});

const PLACE = { board: str<BoardId>(), repo: str(), by: str<PersonId>(), paused: int() };
const Places = issueCrunchPlugin.table("coding-places", {
	version: 1,
	columns: { ...PLACE, workplace: json(Workplace, { version: 1 }) },
	key: ["board"],
});

const LEFT = { board: str<BoardId>(), issue: int(), why: str() };
const Left = issueCrunchPlugin.table("coding-left", { version: 1, columns: LEFT, key: ["board", "issue"] });

const Run = obj({ ...RUN, report: Report, trouble: Trouble });
export type RunV4 = Static<typeof Run>;

/** The store object of 0.4.1 by its own name, so its tables are the shipped ones, with one write for a test. */
export const CodingV4 = issueCrunchPlugin.local("coding", {
	version: 1,
	params: {},
	members: {
		put: method(obj({ runs: arr(Run), places: arr(obj({ ...PLACE, workplace: Workplace })), left: arr(obj(LEFT)) })),
	},
});

export const codingOfVersionFour = defineFacet((host) => {
	host.serve(CodingV4, (_params, self) => {
		const [runs, places, left] = [self.table(Runs), self.table(Places), self.table(Left)];
		return {
			put: (rows, ctx) =>
				self.tx(async (tx) => {
					for (const row of rows.runs) tx.put(runs, row);
					for (const row of rows.places) tx.put(places, row);
					for (const row of rows.left) tx.put(left, row);
					return null;
				}, ctx),
		};
	});
});
