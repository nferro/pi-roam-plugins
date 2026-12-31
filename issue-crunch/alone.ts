// What a board shows of one issue or pull request, by its number: its own row, and what belongs to it. Pure, and from the same rows
// as the lists (`sections.ts`), so both offer the same.
import type { Issue, Remains, Run, Snapshot } from "./contract.ts";
import { type EpicGroup, groupsOf, type KeptOf, type PullRow, type PullsKnown, type Row, rowsOf } from "./sections.ts";

/**
 * The one asked for. `issue`: it is open, but the lists show its pull request in its place. `epic`: a heading over its open issues.
 * `none`: it is not on the board.
 */
export type Own =
	| { readonly kind: "row"; readonly row: Row }
	| { readonly kind: "issue"; readonly issue: Issue }
	| { readonly kind: "epic"; readonly group: EpicGroup }
	| { readonly kind: "none" };

export type Alone = {
	readonly own: Own;
	/** The open pull requests of an issue. */
	readonly pulls: readonly PullRow[];
	/** The issues of a pull request; one that is closed is not known any more. */
	readonly issues: readonly { readonly number: number; readonly own: Own }[];
	/** Every number the page is about, but for the pull requests of an issue. */
	readonly about: ReadonlySet<number>;
};

export function aloneOf(
	number: number,
	snapshot: Snapshot,
	kept: KeptOf,
	frozen: boolean,
	runs: readonly Run[],
	known: PullsKnown,
): Alone {
	const rows = rowsOf(snapshot, kept, frozen, runs, known);
	const ownOf = (wanted: number): Own => {
		const row = rows.find((one) => (one.kind === "pull" ? one.pull : one.issue).number === wanted);
		if (row !== undefined) return { kind: "row", row };
		const group = groupsOf(snapshot, kept, frozen, runs, known).find(({ epic }) => epic?.number === wanted);
		if (group !== undefined) return { kind: "epic", group };
		const issue = snapshot.issues.find((one) => one.number === wanted);
		return issue === undefined ? { kind: "none" } : { kind: "issue", issue };
	};
	const own = ownOf(number);
	const issues = own.kind === "row" && own.row.kind === "pull" ? issuesOf(own.row) : [];
	return {
		own,
		pulls: rows.filter((row): row is PullRow => row.kind === "pull" && issuesOf(row).includes(number)),
		issues: issues.map((issue) => ({ number: issue, own: ownOf(issue) })),
		about: new Set([number, ...issues]),
	};
}

/** The issues that the pull request of `row` says it closes, and the one its agent was given. */
function issuesOf({ pull, run }: PullRow): number[] {
	return [...new Set([...pull.issues, ...(run === undefined ? [] : [run.issue])])];
}

/** What is left on a machine of issue or pull request `number`, or of one of the issues `about`. */
export function leftOf(
	remains: readonly Remains[],
	repo: string,
	number: number,
	about: ReadonlySet<number>,
): readonly Remains[] {
	return remains.filter((one) => one.repo === repo && (about.has(one.issue) || one.pull === number));
}
