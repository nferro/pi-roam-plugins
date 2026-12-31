// The boards' store as version 0.1.0 of the plugin shipped it, copied and never changed: what wrote the boards people have.
// Its shapes are written out here, not imported, so a stored shape edited in place fails `version-1.test.ts`.
import {
	arr,
	bool,
	defineFacet,
	EpochMs,
	epochNow,
	int,
	json,
	method,
	obj,
	oneOf,
	opt,
	str,
} from "@earendil-works/pi-roam/v1";
import type { BoardId } from "../contract.ts";
import { issueCrunchPlugin } from "../plugin.ts";

const RepoName = str({ min: 3, max: 140, pattern: "^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$" });

const Snapshot = obj({
	repo: RepoName,
	defaultBranch: str(),
	issues: arr(
		obj({ number: int(), title: str(), url: str(), labels: arr(str()), parent: opt(int()), blockedBy: int() }),
	),
	pulls: arr(
		obj({
			number: int(),
			title: str(),
			url: str(),
			draft: bool(),
			held: bool(),
			base: str(),
			conflict: bool(),
			checks: oneOf("none", "running", "failed", "passed"),
			issues: arr(int()),
		}),
	),
	epics: arr(obj({ number: int(), title: str(), url: str(), open: bool(), total: int(), closed: int() })),
	landed: arr(obj({ issue: int(), pull: int(), url: str(), branch: str(), inDefault: bool() })),
});

const Boards = issueCrunchPlugin.table("boards", {
	version: 1,
	columns: { board: str<BoardId>(), repo: str(), asked: EpochMs, checked: EpochMs, problem: str() },
	key: ["board"],
});

const Snapshots = issueCrunchPlugin.table("snapshots", {
	version: 1,
	columns: { board: str<BoardId>(), snapshot: json(Snapshot, { version: 1 }) },
	key: ["board"],
});

/** The store object of version 1 by its own name, so its tables are the shipped ones, with one write for a test. */
export const StoreV1 = issueCrunchPlugin.local("store", {
	version: 1,
	params: {},
	members: { put: method(obj({ board: str<BoardId>(), problem: str(), snapshot: Snapshot })) },
});

export const versionOne = defineFacet((host) => {
	host.serve(StoreV1, (_params, self) => {
		const boards = self.table(Boards);
		const snapshots = self.table(Snapshots);
		return {
			put: ({ board, problem, snapshot }, ctx) =>
				self.tx(async (tx) => {
					const now = epochNow();
					tx.put(boards, { board, repo: snapshot.repo, asked: now, checked: now, problem });
					tx.put(snapshots, { board, snapshot });
					return null;
				}, ctx),
		};
	});
});
