// Applies on GitHub what a person pressed: one loop on the server, one issue at a time. The press is stored first, so a
// closed page or a restart in the middle loses nothing: the loop goes on where it was, and `applyTo` repeats nothing.
import {
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
} from "@earendil-works/pi-roam/v1";
import type { ApplyProblem } from "./contract.ts";
import { applyTo, type GitHub, GitHubFailed } from "./github.ts";
import { changed } from "./looks.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { BoardStore } from "./store.ts";
import { type TriageRow, TriageStore, withOwn } from "./triage-store.ts";
import { effectOf } from "./verdicts.ts";

/** After a store that would not take what was done: the next try. */
const AGAIN_MS = 10_000;

/** Starts the loop on `host`, writing through `github`. */
export function serveApplies(host: FacetHost<PiRoamPrincipal>, github: GitHub): void {
	contribute(host, issueCrunchPlugin.id("applies"), (self) => {
		const triage = self.get(TriageStore, {});
		const boards = self.get(BoardStore, {});
		const applying = self.liveQuery(triage.issues.applying, {}, { first: 1 });
		self.onLive(async (ctx) => {
			while (ctx.abortSignal?.aborted !== true) {
				const seen = applying.value;
				// Read as stored now: what is shown may be a commit behind.
				const [next] = (await triage.issues.applying.page({}, 1, ctx)).items;
				if (next !== undefined) await apply(next, triage, boards, github, ctx);
				await changed(applying, seen, next === undefined ? Number.POSITIVE_INFINITY : AGAIN_MS, ctx);
			}
		});
	});
}

/** Applies `row`'s chosen verdict and records what came of it. */
async function apply(
	{ board, repo, comment, triaged }: TriageRow,
	triage: Reference<typeof TriageStore>,
	boards: Reference<typeof BoardStore>,
	github: GitHub,
	ctx: Context,
): Promise<void> {
	const { issue } = triaged;
	let problem: ApplyProblem = "none";
	try {
		const owns = triaged.chosen === "own" ? (await triage.owns.one.page({ board, issue }, 1, ctx)).items : [];
		const found = withOwn(triaged, owns)[triaged.chosen];
		const effect = found === null ? undefined : effectOf(found.verdict);
		if (effect?.kind === "close" || effect?.kind === "label") {
			await applyTo({ repo, number: issue }, effect, comment, github, ctx);
		}
	} catch (error) {
		// Stopped in the middle: the next start goes on with it.
		if (ctx.abortSignal?.aborted === true) return;
		problem = error instanceof GitHubFailed ? error.problem : "failed";
		if (!(error instanceof GitHubFailed)) reportError(`issue-crunch: ${repo}#${issue} was not changed`, error, ctx);
	}
	try {
		if (problem === "none") {
			await triage.applied({ board, issue }, ctx);
			await boards.ask({ board }, ctx);
		} else await triage.notApplied({ board, issue, problem }, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted !== true)
			reportError(`issue-crunch: ${repo}#${issue}'s change was not kept`, error, ctx);
	}
}
