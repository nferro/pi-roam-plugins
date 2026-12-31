// What a triage verdict is and what applying it does on GitHub: closing with a comment, changing the triage labels, or
// nothing. Pure, and the one place that decides it: the page shows what the server then does, word for word.

/** The verdicts a person may give themselves: all that change something. */
export const OWN_VERDICTS = ["done", "obsolete", "duplicate", "ready", "decision", "device", "info", "hold"] as const;
export type OwnVerdict = (typeof OWN_VERDICTS)[number];

/** Every verdict, as an agent reports one. */
export const VERDICTS = [...OWN_VERDICTS, "unsure"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const CONFIDENCES = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/** A verdict with its evidence. `question`: what a person is asked. `duplicateOf`: the issue that covers this one. */
export type Finding = {
	readonly verdict: Verdict;
	readonly evidence: string;
	readonly confidence: Confidence;
	readonly question?: string | undefined;
	readonly duplicateOf?: number | undefined;
};

/** A person's own verdict. `evidence`: their text, posted with a close, else the note on the issue's row (`""`: none). */
export type OwnFinding = {
	readonly verdict: OwnVerdict;
	readonly evidence: string;
	readonly duplicateOf?: number | undefined;
};

/** The triage labels, as the board names them. */
export const LABEL = {
	triage: "needs-triage",
	info: "needs-info",
	ready: "ready-for-agent",
	person: "ready-for-human",
} as const;
export type TriageLabel = (typeof LABEL)[keyof typeof LABEL];

/** What applying a verdict does. `remember`: nothing on GitHub, the board keeps it. `none`: there is nothing to apply. */
export type Effect =
	| { readonly kind: "close"; readonly reason: "COMPLETED" | "NOT_PLANNED" }
	| { readonly kind: "label"; readonly label: TriageLabel }
	| { readonly kind: "remember" }
	| { readonly kind: "none" };

const EFFECT: Readonly<Record<Verdict, Effect>> = {
	done: { kind: "close", reason: "COMPLETED" },
	obsolete: { kind: "close", reason: "NOT_PLANNED" },
	duplicate: { kind: "close", reason: "NOT_PLANNED" },
	ready: { kind: "label", label: LABEL.ready },
	decision: { kind: "label", label: LABEL.person },
	device: { kind: "label", label: LABEL.person },
	info: { kind: "label", label: LABEL.info },
	hold: { kind: "remember" },
	unsure: { kind: "none" },
};

export function effectOf(verdict: Verdict): Effect {
	return EFFECT[verdict];
}

/** Whether applying `verdict` closes its issue: such a verdict gets a second look first. */
export function closes(verdict: Verdict): boolean {
	return EFFECT[verdict].kind === "close";
}

/** The verdicts that stay on the board once applied, on the rows marked for a person. */
export type KeptAs = "decision" | "device" | "hold";

export function keptAs(verdict: Verdict): KeptAs | undefined {
	return verdict === "decision" || verdict === "device" || verdict === "hold" ? verdict : undefined;
}

/** The labels to take off an issue carrying `labels` when it gets `label`: the other triage labels, and no others. */
export function labelsToRemove(labels: readonly string[], label: TriageLabel): string[] {
	const triage: readonly string[] = Object.values(LABEL);
	return labels.filter((one) => one !== label && triage.includes(one));
}

/** The comment a closing finding posts, with `defaultBranch` as where the work is; `""` for one that closes nothing. */
export function commentOf(
	{ verdict, evidence, duplicateOf }: Pick<Finding, "verdict" | "evidence" | "duplicateOf">,
	defaultBranch: string,
): string {
	switch (verdict) {
		case "done":
			return `Closing as completed: the work is in \`${defaultBranch}\`.\n\n${evidence}`;
		case "obsolete":
			return `Closing as not planned: this no longer applies.\n\n${evidence}`;
		case "duplicate":
			return `Closing as not planned: #${duplicateOf} covers this.\n\n${evidence}`;
		default:
			return "";
	}
}

/** Whether two looks at one issue came to the same: the same verdict, and for a duplicate the same other issue. */
export function agree(first: Finding, second: Finding): boolean {
	return (
		first.verdict === second.verdict && (first.verdict !== "duplicate" || first.duplicateOf === second.duplicateOf)
	);
}

/** What `finding` about `issue` lacks, in words for the agent that reported it; `undefined`: nothing. */
export function lacks(issue: number, { verdict, evidence, question, duplicateOf }: Finding): string | undefined {
	if (evidence.trim() === "") return "`evidence` is empty: one or two sentences with something to check";
	if (verdict === "duplicate" && duplicateOf === undefined) return "`duplicate` needs `duplicateOf`";
	if (verdict === "duplicate" && duplicateOf === issue) return "an issue is no duplicate of itself";
	if ((verdict === "decision" || verdict === "info") && (question ?? "").trim() === "") {
		return `\`${verdict}\` needs \`question\`: what a person has to answer`;
	}
	return undefined;
}

/** A person's verdict as it is shown, stored and posted: its text trimmed, another issue's number on a duplicate alone. */
export function ownOf({ verdict, evidence, duplicateOf }: OwnFinding): OwnFinding {
	const own = { verdict, evidence: evidence.trim() };
	return verdict === "duplicate" && duplicateOf !== undefined ? { ...own, duplicateOf } : own;
}

/**
 * What a person's verdict on `issue` lacks: the `text` a close posts, the other issue's number (`duplicate`), or another
 * number than the issue `itself`. `undefined`: nothing.
 */
export function ownLacks(
	issue: number,
	{ verdict, evidence, duplicateOf }: OwnFinding,
): "text" | "duplicate" | "itself" | undefined {
	if (verdict === "duplicate" && duplicateOf === undefined) return "duplicate";
	if (verdict === "duplicate" && duplicateOf === issue) return "itself";
	return closes(verdict) && evidence.trim() === "" ? "text" : undefined;
}

/** The text a person starts from when they turn the finding `shown` into `verdict` (`undefined`: none is shown). */
export function startingText(
	verdict: OwnVerdict | undefined,
	shown: Pick<Finding, "evidence" | "question"> | undefined,
): string {
	if (shown === undefined) return "";
	return verdict !== undefined && closes(verdict) ? shown.evidence : shown.question || shown.evidence;
}
