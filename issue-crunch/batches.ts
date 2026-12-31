// How picked issues are shared out: up to four to a session, the issues of one epic together. Pure.

/** The most issues one session judges. */
export const BATCH_SIZE = 4;

/** The most sessions triaging at once on the whole Pi. */
export const SESSIONS_AT_ONCE = 2;

/** The most issues a person may pick at once. */
export const PICKED_MAX = 40;

/** An issue to judge. `parent`: its epic's number. */
export type Picked = { readonly number: number; readonly parent?: number | undefined };

/**
 * `issues` in batches of at most `size`: each epic's (the epic itself among them) in as few as they fit, then every
 * part into the first batch with room for it whole, the biggest part first.
 */
export function batchesOf(issues: readonly Picked[], size = BATCH_SIZE): number[][] {
	const parents = new Set(issues.map(({ parent }) => parent));
	const parts: number[][] = [];
	const epics = new Map<number, number[]>();
	for (const { number, parent } of issues) {
		const epic = parent ?? (parents.has(number) ? number : undefined);
		if (epic === undefined) parts.push([number]);
		else epics.set(epic, [...(epics.get(epic) ?? []), number]);
	}
	for (const numbers of epics.values()) {
		for (let at = 0; at < numbers.length; at += size) parts.push(numbers.slice(at, at + size));
	}
	const batches: number[][] = [];
	for (const part of parts.sort((a, b) => b.length - a.length)) {
		const roomy = batches.find((batch) => batch.length + part.length <= size);
		if (roomy === undefined) batches.push([...part]);
		else roomy.push(...part);
	}
	return batches;
}
