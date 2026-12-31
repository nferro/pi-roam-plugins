// Triage's results as text to paste elsewhere: every issue with what each look found and a person said, whole. Pure.
import type { Judged, Own, Snapshot, Triaged } from "./contract.ts";

/** The stages whose issues have a result, or none to come: what the board lists under "Triage results". */
export const WITH_RESULT: ReadonlySet<Triaged["stage"]> = new Set(["judged", "applying", "failed", "stalled"]);

/** The results in `triaged` as Markdown, one block per issue, in the board's order. */
export function resultsText({ issues }: Snapshot, triaged: readonly Triaged[]): string {
	const titles = new Map(issues.map(({ number, title }) => [number, title]));
	return triaged
		.filter(({ stage }) => WITH_RESULT.has(stage))
		.map(({ issue, first, second, trouble, own }) => {
			const lines = [`#${issue} ${titles.get(issue) ?? ""}`.trim()];
			if (first !== null) lines.push(...lookLines("First look", first));
			if (second !== null) lines.push(...lookLines("Second look", second));
			if (trouble !== "none") lines.push(`- ${first === null ? "No verdict" : "Second look"}: ${trouble}`);
			if (own !== null) {
				lines.push(`- A person's verdict: ${named(own)}.${own.evidence === "" ? "" : ` ${own.evidence}`}`);
			}
			return lines.join("\n");
		})
		.join("\n\n");
}

/** A verdict's name, with the other issue of a duplicate. */
function named({ verdict, duplicateOf }: Judged | Own): string {
	return duplicateOf === undefined ? verdict : `${verdict} of #${duplicateOf}`;
}

function lookLines(look: string, found: Judged): string[] {
	const { confidence, evidence, question } = found;
	const lines = [`- ${look}: ${named(found)} (${confidence}). ${evidence}`];
	if (question !== undefined && question !== "") lines.push(`  Question: ${question}`);
	return lines;
}
