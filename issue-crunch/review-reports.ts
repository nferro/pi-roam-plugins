// Where review sessions report (`ReviewReports`), on the server. It lets in agents only, each as its own session; the store
// refuses one that reviews another pull request; and a report counts only for the commit GitHub has at that moment.
import {
	type Admission,
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type Reference,
	reportError,
} from "@earendil-works/pi-roam/v1";
import { CodingStore } from "./coding-store.ts";
import { ReviewReports } from "./contract.ts";
import type { Desk, DeskOf } from "./desk.ts";
import { PAUSE_MS } from "./git.ts";
import { type GitHub, GitHubFailed, pullAt } from "./github.ts";
import type { MachinesOf } from "./machine.ts";
import { bringPull, type Fetcher } from "./review-fetch.ts";
import type { ReviewRow } from "./review-store.ts";
import { type At, reviewLacks } from "./reviews.ts";
import { BoardStore } from "./store.ts";
import type { Turns } from "./turns.ts";

const AGENT: Admission<Record<string, never>> = allow({});
const NOT_AGENT: Admission<never> = deny("issue-crunch: only a review session's agents report on a pull request");

type Parts = {
	readonly github: GitHub;
	readonly deskOf: DeskOf;
	readonly machinesOf: MachinesOf;
	readonly fetches: Turns;
	readonly retryMs: number;
};

/** Serves `ReviewReports` on `host`. */
export function serveReviewReports(
	host: FacetHost<PiRoamPrincipal>,
	{ github, deskOf, machinesOf, fetches, retryMs }: Parts,
): void {
	host.serve(
		ReviewReports,
		({ board }, principal, _admitted, self) => {
			const coding = self.get(CodingStore, {});
			const boards = self.get(BoardStore, {});
			const desk = deskOf(self);
			const fetcher = { machines: machinesOf(self), fetches, pauseMs: Math.min(PAUSE_MS, retryMs) };
			return {
				report: async ({ pull, ...said }, ctx) => {
					// Admitted: a session's worker, whose agents act through it.
					if (principal.kind !== "worker") throw refusal("no session reports this");
					const { session } = principal;
					// Before GitHub is asked anything for it.
					const review = await coding.reviewGiven({ board, pull, session }, ctx);
					if (review.stage === "reviewed") return null;
					const lacks = reviewLacks(said);
					if (lacks !== undefined) throw refusal(lacks);
					const now = await pullAt({ repo: review.repo, number: pull }, github, ctx).catch((error: unknown) => {
						if (!(error instanceof GitHubFailed)) throw error;
						throw refusal(`GitHub could not be asked about #${pull}. Report again in a few minutes`);
					});
					if (now?.open !== true) {
						await boards.ask({ board }, ctx);
						throw refusal(`#${pull} is not open any more. There is nothing left to review: stop here`);
					}
					const { head, base } = now;
					if (base !== review.base) {
						// Another branch makes it another change, also at the same commit.
						const at = { head, base };
						await coding.reviewStep({ board, pull, event: { kind: "retargeted", session, at } }, ctx);
						throw refusal(`#${pull} goes into another branch now, so another session reviews it anew. Stop here`);
					}
					if (head !== said.head) {
						await coding.reviewStep({ board, pull, event: { kind: "moved", session, head } }, ctx);
						const there = await isBrought({ coding, desk, fetcher }, review, { head, base }, ctx);
						const how = there
							? "The clone has it, so read it from git"
							: `The clone does not have it, so read it with \`gh pr diff ${pull} --repo ${review.repo}\``;
						throw refusal(
							`#${pull} is at commit ${head} now, not ${said.head}. Look at what was added since. ${how}. ` +
								"Then report on the whole pull request again, with that commit as `head`",
						);
					}
					await coding.reviewReport({ board, pull, session, report: { ...said, base, session } }, ctx);
					// What comes next waits for a look at GitHub that is newer than this.
					await boards.ask({ board }, ctx);
					return null;
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "worker" ? AGENT : NOT_AGENT) },
	);
}

/** Fetches commit `at` for the reviewer, who fetches nothing itself; answers whether the clone has it. */
async function isBrought(
	{
		coding,
		desk,
		fetcher,
	}: { readonly coding: Reference<typeof CodingStore>; readonly desk: Desk; readonly fetcher: Fetcher },
	{ board, pull, by }: ReviewRow,
	at: At,
	ctx: Context,
): Promise<boolean> {
	try {
		const [place] = (await coding.places.one.page({ board }, 1, ctx)).items;
		const project = await desk.projectOf(board, ctx);
		if (place === undefined || project === null) return false;
		return (await bringPull(fetcher, { pull, at, place, project, by }, ctx)) === undefined;
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		reportError(`issue-crunch: #${pull} at ${at.head} was not fetched for its reviewer`, error, ctx);
		return false;
	}
}

function refusal(words: string) {
	return invalid("args", `issue-crunch: ${words}`);
}
