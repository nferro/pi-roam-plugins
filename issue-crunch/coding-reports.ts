// Where the sessions that build issues report (`CodingReports`), on the server. It lets in agents only, each as its own
// session; the store refuses one that builds another issue; and a pull request counts only once GitHub bears it out.
import {
	type Admission,
	allow,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { isPlainBranch } from "./branches.ts";
import { CodingStore } from "./coding-store.ts";
import { CodingReports } from "./contract.ts";
import { type GitHub, GitHubFailed, pullAt } from "./github.ts";
import { outcomeLacks } from "./outcomes.ts";
import { pullProblems } from "./pull-check.ts";
import { BoardStore } from "./store.ts";
import { TriageStore } from "./triage-store.ts";

const AGENT: Admission<Record<string, never>> = allow({});
const NOT_AGENT: Admission<never> = deny("issue-crunch: only the agents that build an issue report on it");

/** Serves `CodingReports` on `host`, asking `github` about pull requests. */
export function serveCodingReports(host: FacetHost<PiRoamPrincipal>, github: GitHub): void {
	host.serve(
		CodingReports,
		({ board }, principal, _admitted, self) => {
			const coding = self.get(CodingStore, {});
			const triage = self.get(TriageStore, {});
			const boards = self.get(BoardStore, {});
			return {
				report: async (report, ctx) => {
					// Admitted: a session's worker, whose agents act through it.
					if (principal.kind !== "worker") throw refusal("no session reports this");
					const { session } = principal;
					const { issue, outcome } = report;
					const lacks = outcomeLacks(report);
					if (lacks !== undefined) throw refusal(lacks);
					// Before GitHub is asked anything for it.
					const run = await coding.given({ board, issue, session }, ctx);
					const { repo, base, branch } = run;
					if (outcome === "pr") {
						const number = report.pull!;
						const pull = await pullAt({ repo, number }, github, ctx).catch((error: unknown) => {
							if (!(error instanceof GitHubFailed)) throw error;
							throw refusal(`GitHub could not be asked about #${number}. Report again in a few minutes`);
						});
						const [review] = (await coding.reviews.one.page({ board, pull: number }, 1, ctx)).items;
						// One the board took from this agent before may have been put into another branch since, by a person.
						const known = run.report?.pull === number || review?.issue === issue;
						if (known && pull?.open === true && pull.branch === branch && pull.base !== base) {
							if (!isPlainBranch(pull.base)) {
								throw refusal(
									`#${number} goes into a branch now whose name can't be given to you. Never change that: report \`blocked\``,
								);
							}
							await coding.step({ board, issue, event: { kind: "rebased", session, base: pull.base } }, ctx);
							throw refusal(
								`#${number} goes into \`${pull.base}\` now, not \`${base}\`. A person may have changed that, so never change that ` +
									"back. Look at your change against that branch, run the checks again if that makes a difference, and report again",
							);
						}
						const problems = pullProblems(pull, { issue, base, branch });
						if (problems.length > 0) throw refusal(`#${number} is not taken: ${problems.join("; ")}`);
					}
					if (outcome === "done") {
						// First of the two: reported again after a crash in between, it is the same finding once more.
						const found = { verdict: "done", evidence: report.evidence!, confidence: "medium", session } as const;
						await triage.found({ board, issue, repo, found }, ctx);
					}
					await coding.report({ board, session, report }, ctx);
					// Its row is the pull request's as soon as the board has seen that, and its review waits for a look too.
					if (outcome === "pr") await boards.ask({ board }, ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) => constant(principal.kind === "worker" ? AGENT : NOT_AGENT),
			// A session at work since before an update may report as it was told to then.
			accepts: { 1: { methods: { report: { args: (old) => old } } } },
		},
	);
}

function refusal(words: string) {
	return invalid("args", `issue-crunch: ${words}`);
}
