// How an agent that builds an issue ends its turn, and what each outcome has to say. Pure.

/**
 * `pr`: its pull request is open. `blocked`: something is in the way. `decision`: a person has to choose. `done`: the work
 * was there already.
 */
export const OUTCOMES = ["pr", "blocked", "decision", "done"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** An outcome with its words; which of them it needs, `outcomeLacks` says. */
export type Said = {
	readonly outcome: Outcome;
	readonly pull?: number | undefined;
	readonly checked?: string | undefined;
	readonly toCheck?: string | undefined;
	readonly blocker?: string | undefined;
	readonly question?: string | undefined;
	readonly options?: readonly string[] | undefined;
	readonly pick?: string | undefined;
	readonly evidence?: string | undefined;
};

/** What a report lacks, in words for the agent that made it; `undefined`: nothing. */
export function outcomeLacks(said: Said): string | undefined {
	switch (said.outcome) {
		case "pr":
			if (said.pull === undefined) return "`pr` needs `pull`: the pull request's number";
			if (empty(said.checked)) return "`pr` needs `checked`: which checks ran, how they went, and which did not run";
			return empty(said.toCheck) ? '`pr` needs `toCheck`: what a person must still check, or "Nothing"' : undefined;
		case "blocked":
			return empty(said.blocker) ? "`blocked` needs `blocker`: what is in the way, and what you tried" : undefined;
		case "decision":
			if (empty(said.question)) return "`decision` needs `question`: one question a person can answer";
			if ((said.options ?? []).length < 2) return "`decision` needs `options`: at least two to choose from";
			return empty(said.pick) ? "`decision` needs `pick`: the option you would take, and why" : undefined;
		case "done":
			return empty(said.evidence)
				? "`done` needs `evidence`: one or two sentences with something to check, such as a commit"
				: undefined;
	}
}

function empty(text: string | undefined): boolean {
	return text === undefined || text.trim() === "";
}
