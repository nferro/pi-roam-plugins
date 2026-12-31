// A row of the board as the agents' tools answer it: short, so that a list costs an agent's context little. Pure.
import { bool, described, int, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { type Run, RunStage } from "./contract.ts";
import { isBlocking } from "./reviews.ts";
import type { PullRow, Row } from "./sections.ts";

export const ShownRow = obj({
	number: int(),
	kind: oneOf("issue", "pull"),
	title: str(),
	stage: str(),
	epic: opt(int()),
	waitsFor: opt(described(str(), "What triage left it waiting for: decision, device or hold")),
	question: opt(described(str(), "What a person is asked about it, or noted on it")),
	run: opt(
		described(
			obj({ stage: RunStage, session: str(), branch: str(), base: str(), pull: opt(int()) }),
			"An agent's work on it, from the queue on",
		),
	),
	head: opt(described(str(), "A pull request's newest commit")),
	review: opt(
		described(
			obj({ stage: str(), head: str(), blocking: bool(), findings: int(), session: str() }),
			"A pull request's newest review: `stage` where it is, `head` the commit its report is about (empty: none yet)",
		),
	),
});
export type ShownRow = Static<typeof ShownRow>;

/** `row` as the agents' tools answer it. */
export function shownRow(row: Row): ShownRow {
	const run = row.run === undefined ? {} : { run: shownRun(row.run) };
	if (row.kind === "pull") {
		const { pull, kind, stage, head } = row;
		return {
			number: pull.number,
			kind,
			title: pull.title,
			stage,
			...run,
			...(head === undefined ? {} : { head: head.head }),
			...(row.review === undefined ? {} : { review: shownReview(row.review) }),
		};
	}
	const { number, title, parent } = row.issue;
	const report = row.stage === "waiting" ? row.run?.report : undefined;
	const asked = report?.question ?? report?.blocker ?? row.kept?.note;
	return {
		number,
		kind: row.kind,
		title,
		stage: row.stage,
		...(parent === undefined ? {} : { epic: parent }),
		...(row.kept?.as === undefined ? {} : { waitsFor: row.kept.as }),
		...(asked === undefined || asked === "" ? {} : { question: asked }),
		...run,
	};
}

function shownReview({ stage, session, report }: NonNullable<PullRow["review"]>) {
	const { head = "", findings = [] } = report ?? {};
	return { stage, head, blocking: isBlocking(report), findings: findings.length, session: report?.session ?? session };
}

function shownRun({ stage, session, branch, base, report }: Run) {
	return { stage, session, branch, base, ...(report?.pull === undefined ? {} : { pull: report.pull }) };
}
