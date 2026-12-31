// All that a board knows at this moment, from whoever holds it with Read: what the agents' tools work from.
import type { WithTicks } from "@earendil-works/pi-roam/v1";
import type { BoardKind, BoardNow } from "./contract.ts";

type Readable = WithTicks<(typeof BoardKind)["contract"], ["read"]>;

export function nowOf(held: Readable): BoardNow {
	return {
		repo: held.repo.value,
		snapshot: held.snapshot.value,
		freshness: held.freshness.value,
		triaged: held.triaged.value,
		frozen: held.frozen.value,
		runs: held.runs.value,
		queue: held.queue.value,
		heads: held.heads.value,
		reviews: held.reviews.value,
		rounds: held.rounds.value,
		merges: held.merges.value,
		remains: held.remains.value,
		merged: held.merged.value,
	};
}
