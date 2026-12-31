// The two tables version 0.3.0 of the plugin added, as it shipped them, copied and never changed: a frozen branch and a
// person's own verdict. Their shapes are written out here, not imported, so a stored shape edited in place fails
// `version-3.test.ts`. The other tables did not change since 0.2.0: `version-1.ts` and `version-2.ts` have them.
import { arr, bool, defineFacet, int, json, method, obj, opt, str } from "@earendil-works/pi-roam/v1";
import type { BoardId } from "../contract.ts";
import { issueCrunchPlugin } from "../plugin.ts";

const Freezes = issueCrunchPlugin.table("freezes", {
	version: 1,
	columns: { board: str<BoardId>(), frozen: bool() },
	key: ["board"],
});

const Own = obj({ verdict: str(), evidence: str(), duplicateOf: opt(int()) });
const Owns = issueCrunchPlugin.table("triage-own", {
	version: 1,
	columns: { board: str<BoardId>(), issue: int(), own: json(Own, { version: 1 }) },
	key: ["board", "issue"],
});

/** The boards' store object of 0.3.0 by its own name, so its table is the shipped one, with one write for a test. */
export const FreezesV3 = issueCrunchPlugin.local("store", {
	version: 2,
	params: {},
	members: { freeze: method(obj({ board: str<BoardId>(), frozen: bool() })) },
});

/** Triage's, likewise. */
export const OwnsV3 = issueCrunchPlugin.local("triage", {
	version: 2,
	params: {},
	members: { own: method(arr(obj({ board: str<BoardId>(), issue: int(), own: Own }))) },
});

export const versionThree = defineFacet((host) => {
	host.serve(FreezesV3, (_params, self) => {
		const freezes = self.table(Freezes);
		return {
			freeze: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(freezes, row);
					return null;
				}, ctx),
		};
	});
	host.serve(OwnsV3, (_params, self) => {
		const owns = self.table(Owns);
		return {
			own: (rows, ctx) =>
				self.tx(async (tx) => {
					for (const row of rows) tx.put(owns, row);
					return null;
				}, ctx),
		};
	});
});
