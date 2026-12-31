// The tables version 0.5.0 of the plugin added, as it shipped them, copied and never changed: reviews, their rounds and models,
// presses to merge and the gate, and what a look found of the open pull requests. Their shapes are written out here, not imported,
// so a stored shape edited in place fails `version-5.test.ts`. The other tables did not change since 0.4.1: `version-1.ts` to
// `version-4.ts` have them.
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

const Model = nullable(obj({ provider: str(), model: str(), thinking: str() }));
const Full = obj({
	head: str(),
	base: str(),
	session: str<SessionId>(),
	findings: arr(obj({ kind: str(), file: opt(str()), line: opt(int()), wrong: str(), shown: str() })),
	checked: str(),
	byHand: str(),
});
const REVIEW = {
	board: str<BoardId>(),
	pull: int(),
	repo: str(),
	stage: str(),
	since: int(),
	by: str<PersonId>(),
	issue: int(),
	turn: str(),
	attempt: int(),
	head: str(),
	base: str(),
	session: str<SessionId>(),
	briefedAt: int(),
	heardAt: int(),
	remindedAt: int(),
	winding: bool(),
	due: bool(),
	returned: str(),
	over: bool(),
};
const TOLD = {
	trouble: nullable(obj({ step: str(), detail: str() })),
	report: nullable(Full),
	claims: obj({ checked: str(), toCheck: str() }),
	answers: arr(obj({ to: str(), text: str() })),
	before: nullable(obj({ report: Full, answer: str() })),
};
const Reviews = issueCrunchPlugin.table("reviews", {
	version: 1,
	columns: {
		...REVIEW,
		trouble: json(TOLD.trouble, { version: 1 }),
		report: json(TOLD.report, { version: 1 }),
		claims: json(TOLD.claims, { version: 1 }),
		answers: json(TOLD.answers, { version: 1 }),
		before: json(TOLD.before, { version: 1 }),
	},
	key: ["board", "pull"],
});
const Review = obj({ ...REVIEW, ...TOLD });
export type ReviewV5 = Static<typeof Review>;

const ROUNDS = { board: str<BoardId>(), issue: int(), findingsBack: int(), fixesBack: int() };
const Rounds = issueCrunchPlugin.table("review-rounds", { version: 1, columns: ROUNDS, key: ["board", "issue"] });

const Models = issueCrunchPlugin.table("review-models", {
	version: 1,
	columns: {
		board: str<BoardId>(),
		review: json(Model, { version: 1 }),
		recheck: json(Model, { version: 1 }),
	},
	key: ["board"],
});

const Shown = nullable(obj({ session: str<SessionId>(), head: str(), base: str() }));
const PRESS = {
	board: str<BoardId>(),
	pull: int(),
	press: str(),
	repo: str(),
	by: str<PersonId>(),
	head: str(),
	base: str(),
	pressedAt: int(),
	stage: str(),
	since: int(),
	problem: str(),
	detail: str(),
};
const Presses = issueCrunchPlugin.table("merge-presses", {
	version: 1,
	columns: {
		...PRESS,
		against: json(arr(str()), { version: 1 }),
		skipped: json(arr(str()), { version: 1 }),
		review: json(Shown, { version: 1 }),
	},
	key: ["board", "pull"],
});

const GATE = { board: str<BoardId>(), frozen: bool() };
const Gates = issueCrunchPlugin.table("merge-gates", { version: 1, columns: GATE, key: ["board"] });

const Found = arr(obj({ pull: int(), head: str(), merge: str(), skipped: arr(str()), unclear: bool() }));
const HEADS = { board: str<BoardId>(), repo: str(), since: int(), whole: bool() };
const Heads = issueCrunchPlugin.table("pull-heads", {
	version: 1,
	columns: { ...HEADS, heads: json(Found, { version: 1 }) },
	key: ["board"],
});

/** The coding agents' store object of 0.5.0 by its own name, so its tables are the shipped ones, with one write for a test. */
export const CodingV5 = issueCrunchPlugin.local("coding", {
	version: 2,
	params: {},
	members: {
		put: method(
			obj({
				reviews: arr(Review),
				rounds: arr(obj(ROUNDS)),
				models: arr(obj({ board: str<BoardId>(), review: Model, recheck: Model })),
				presses: arr(obj({ ...PRESS, against: arr(str()), skipped: arr(str()), review: Shown })),
				gates: arr(obj(GATE)),
			}),
		),
	},
});

/** The boards', likewise. */
export const HeadsV5 = issueCrunchPlugin.local("store", {
	version: 3,
	params: {},
	members: { heads: method(obj({ ...HEADS, heads: Found })) },
});

export const versionFive = defineFacet((host) => {
	host.serve(CodingV5, (_params, self) => {
		const [reviews, rounds, models] = [self.table(Reviews), self.table(Rounds), self.table(Models)];
		const [presses, gates] = [self.table(Presses), self.table(Gates)];
		return {
			put: (rows, ctx) =>
				self.tx(async (tx) => {
					for (const row of rows.reviews) tx.put(reviews, row);
					for (const row of rows.rounds) tx.put(rounds, row);
					for (const row of rows.models) tx.put(models, row);
					for (const row of rows.presses) tx.put(presses, row);
					for (const row of rows.gates) tx.put(gates, row);
					return null;
				}, ctx),
		};
	});
	host.serve(HeadsV5, (_params, self) => {
		const heads = self.table(Heads);
		return {
			heads: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(heads, row);
					return null;
				}, ctx),
		};
	});
});
