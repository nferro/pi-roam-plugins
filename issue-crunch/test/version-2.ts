// Triage's store as version 0.2.0 of the plugin shipped it, copied and never changed: what wrote the triage people have.
// Its shapes are written out here, not imported, so a stored shape edited in place fails `version-2.test.ts`. The boards'
// tables did not change between 0.1.0 and 0.2.0: `version-1.ts` has them.
import {
	arr,
	bool,
	defineFacet,
	EpochMs,
	int,
	json,
	method,
	nullable,
	obj,
	opt,
	type SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { BoardId } from "../contract.ts";
import { issueCrunchPlugin } from "../plugin.ts";

const Judged = obj({
	verdict: str(),
	evidence: str(),
	confidence: str(),
	question: opt(str()),
	duplicateOf: opt(int()),
	session: str<SessionId>(),
});
const Model = obj({ provider: str(), model: str(), thinking: str() });

const ISSUE = {
	board: str<BoardId>(),
	issue: int(),
	repo: str(),
	batch: str(),
	stage: str(),
	first: json(nullable(Judged), { version: 1 }),
	second: json(nullable(Judged), { version: 1 }),
	trouble: str(),
	session: str<SessionId>(),
	chosen: str(),
	comment: str(),
	problem: str(),
	since: EpochMs,
};
const Issues = issueCrunchPlugin.table("triage-issues", {
	version: 1,
	columns: ISSUE,
	key: ["board", "issue"],
	indexes: { by_stage: ["stage", "board", "issue"], by_batch: ["batch", "board", "issue"] },
});

const BATCH = {
	batch: str(),
	board: str<BoardId>(),
	repo: str(),
	look: str(),
	attempt: int(),
	by: str(),
	issues: json(arr(int()), { version: 1 }),
	running: bool(),
	session: str<SessionId>(),
	before: str(),
	judge: str(),
	briefedAt: EpochMs,
	heardAt: EpochMs,
	remindedAt: EpochMs,
};
const Batches = issueCrunchPlugin.table("triage-batches", {
	version: 1,
	columns: BATCH,
	key: ["batch"],
	indexes: { by_board: ["board", "batch"], by_session: ["session", "batch"] },
});

const Models = issueCrunchPlugin.table("triage-models", {
	version: 1,
	columns: {
		board: str<BoardId>(),
		first: json(nullable(Model), { version: 1 }),
		second: json(nullable(Model), { version: 1 }),
	},
	key: ["board"],
});

/** The store object of 0.2.0 by its own name, so its tables are the shipped ones, with one write for a test. */
export const TriageStoreV2 = issueCrunchPlugin.local("triage", {
	version: 1,
	params: {},
	members: {
		put: method(
			obj({
				issues: arr(obj({ ...ISSUE, first: nullable(Judged), second: nullable(Judged) })),
				batches: arr(obj({ ...BATCH, issues: arr(int()) })),
				models: arr(obj({ board: str<BoardId>(), first: nullable(Model), second: nullable(Model) })),
			}),
		),
	},
});

export const triageOfVersionTwo = defineFacet((host) => {
	host.serve(TriageStoreV2, (_params, self) => {
		const issues = self.table(Issues);
		const batches = self.table(Batches);
		const models = self.table(Models);
		return {
			put: (rows, ctx) =>
				self.tx(async (tx) => {
					for (const row of rows.issues) tx.put(issues, row);
					for (const row of rows.batches) tx.put(batches, row);
					for (const row of rows.models) tx.put(models, row);
					return null;
				}, ctx),
		};
	});
});
