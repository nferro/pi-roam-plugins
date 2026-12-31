// What a holder of the board kind's version 2 sees of triage: a page that was open during the update, until it is loaded
// again. Pure.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Triaged, TriagedV2 } from "./contract.ts";

/**
 * `triaged` without what version 2 doesn't know. A person's own verdict stands where the first look's would, so the page
 * never shows the verdict they turned down as the one that counts.
 */
export function asVersion2({ own, chosen, ...rest }: Triaged): TriagedV2 {
	if (chosen !== "own") return { ...rest, chosen };
	if (own === null) return { ...rest, chosen: "first" };
	const session = "" as SessionId;
	// Version 2 takes no empty evidence.
	const first = { ...own, evidence: own.evidence || "No note.", confidence: "high", session } as const;
	return { ...rest, first, second: null, chosen: "first" };
}
