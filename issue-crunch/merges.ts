// Merges what a person pressed: one loop on the server, one pull request at a time. A press is stored first
// (`merge-store.ts`). Then comes the last look, in this order: whether that person may still merge, what GitHub says now, and
// in one transaction all that Pi knows (the freeze, the review, the run) against what the person saw. That transaction marks
// the press as sent, and the very next thing is the request to GitHub, once. Whatever came of that is asked of GitHub too: a
// press whose answer got lost is never sent again.
import {
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { CodingStore } from "./coding-store.ts";
import type { Desk, DeskOf } from "./desk.ts";
import type { FreezeGate } from "./freeze-gate.ts";
import { PAUSE_MS } from "./git.ts";
import { type GitHub, GitHubFailed, mergeAt, type PullNow, pullAt } from "./github.ts";
import { BOARDS_MAX, changed } from "./looks.ts";
import { type MergeProblem, mergeBar } from "./merge-rules.ts";
import { isUnderWay, type Looked, PRESSES_MAX, type PressRow } from "./merge-store.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { bounded } from "./standings.ts";
import { BoardStore } from "./store.ts";

/** After a press whose end is not known, or not stored: the next try. */
const AGAIN_MS = 10_000;

/** How often GitHub is asked again: whether a pull request can be merged, which it may still work out, or whether it was. */
const ASKS = 6;

/** Starts the loop on `host`. `retryMs`: `RETRY_MS`, but in tests. */
export function serveMerges(
	host: FacetHost<PiRoamPrincipal>,
	{
		github,
		deskOf,
		retryMs,
		freezing,
	}: {
		readonly github: GitHub;
		readonly deskOf: DeskOf;
		readonly retryMs: number;
		readonly freezing: FreezeGate;
	},
): void {
	contribute(host, issueCrunchPlugin.id("merge-loop"), (self) => {
		const coding = self.get(CodingStore, {});
		const boards = self.get(BoardStore, {});
		const merging = { boards, coding, github, desk: deskOf(self), pauseMs: Math.min(PAUSE_MS, retryMs) };
		const presses = self.liveQuery(coding.presses.all, {}, { first: PRESSES_MAX });
		self.onLive(async (ctx) => {
			// The server may have ended in the middle of a switch.
			for (const { board } of (await boards.boards.all.page({}, BOARDS_MAX, ctx)).items) {
				await freezing.follow({ boards, coding }, board, ctx);
			}
			while (ctx.abortSignal?.aborted !== true) {
				const seen = presses.value;
				// Read as stored now: what is shown may be a commit behind.
				const [next] = (await coding.presses.all.page({}, PRESSES_MAX, ctx)).items
					.filter(({ stage }) => isUnderWay(stage))
					.sort((a, b) => (a.press < b.press ? -1 : 1));
				if (next !== undefined) {
					await carryOut(next, merging, ctx).catch((error: unknown) => {
						// The board says itself that GitHub can't be read.
						if (ctx.abortSignal?.aborted === true || error instanceof GitHubFailed) return;
						reportError(`issue-crunch: the press on ${next.repo}#${next.seen.pull} hangs`, error, ctx);
					});
				}
				await changed(presses, seen, next === undefined ? Number.POSITIVE_INFINITY : AGAIN_MS, ctx);
			}
		});
	});
}

type Merging = {
	readonly boards: Reference<typeof BoardStore>;
	readonly coding: Reference<typeof CodingStore>;
	readonly github: GitHub;
	readonly desk: Desk;
	readonly pauseMs: number;
};

/** Why a press came to nothing. */
type Refusal = { readonly problem: MergeProblem; readonly detail: string };

const because = (problem: MergeProblem, detail = ""): Refusal => ({ problem, detail });

/** Does all that is left of `row`: a press that was sent already is only asked about. */
async function carryOut(row: PressRow, merging: Merging, ctx: Context): Promise<void> {
	const { boards, coding, github } = merging;
	const { board, press, seen } = row;
	const of = { board, press, pull: seen.pull };
	const over = async (refusal: Refusal | undefined) => {
		await coding.mergeOver({ ...of, problem: refusal?.problem ?? null, detail: refusal?.detail ?? "" }, ctx);
		// The other pull requests may conflict now, and this one may have changed.
		await boards.ask({ board }, ctx);
	};
	if (row.stage === "sent") return over(await outcomeOf(row, merging, undefined, ctx));
	const looked = await lastLook(row, merging, ctx);
	if ("problem" in looked) return over(looked);
	const answer = await coding.send({ ...of, looked }, ctx);
	if (answer === "refused") await boards.ask({ board }, ctx);
	if (answer !== "sent") return;
	// Nothing is awaited between the two: what was just found to hold is what GitHub is asked for.
	let failed: unknown;
	try {
		if (await mergeAt({ id: looked.pull.id, head: seen.head }, github, ctx)) return await over(undefined);
	} catch (error) {
		if (ctx.abortSignal?.aborted === true) return;
		failed = error;
	}
	await over(await outcomeOf(row, merging, failed, ctx));
}

/** What GitHub says of the pull request of `row`, once the person who pressed is known to still have the right to merge. */
async function lastLook(
	{ board, repo, by, seen }: PressRow,
	{ boards, github, desk, pauseMs }: Merging,
	ctx: Context,
): Promise<(Looked & { readonly pull: PullNow }) | Refusal> {
	for (let left = ASKS; ; left -= 1) {
		// Each time anew, as GitHub may take a while.
		if (!(await bounded((inner) => desk.mayMerge(by, board, inner), ctx))) return because("person");
		let pull: PullNow | undefined;
		try {
			pull = await pullAt({ repo, number: seen.pull }, github, ctx);
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			if (!(error instanceof GitHubFailed)) throw error;
			return because(problemOf(error), error.said);
		}
		if (pull === undefined) return because("missing");
		// Just after a push, or after another merge, GitHub needs a moment.
		if (left === 1 || mergeBar(pull, seen, false) !== "unknown") {
			// One that is switched on from here on closes the gate, which `send` reads.
			const [frozen = false] = (await boards.freezes.one.page({ board }, 1, ctx)).items;
			return { pull, frozen };
		}
		await sleep(pauseMs, ctx);
	}
}

/**
 * What came of asking GitHub to merge `row`, asked of GitHub itself: `undefined` when it is merged. `failed`: how the asking
 * ended (`undefined`: nobody knows, as after a restart). It asks a few times, as also an error may come while GitHub is still
 * at it. Rejects while GitHub can't be asked: the next try asks again.
 */
async function outcomeOf(
	{ repo, seen }: PressRow,
	{ github, pauseMs }: Merging,
	failed: unknown,
	ctx: Context,
): Promise<Refusal | undefined> {
	for (let left = ASKS; ; left -= 1) {
		const pull = await pullAt({ repo, number: seen.pull }, github, ctx);
		if (pull?.merged === true) return undefined;
		if (pull === undefined) return because("missing");
		if (!pull.open) return because("closed");
		if (pull.head !== seen.head) return because("moved");
		if (left === 1) break;
		await sleep(pauseMs, ctx);
	}
	if (!(failed instanceof GitHubFailed) || failed.said === "") return because("noAnswer");
	return because(failed.problem === "failed" ? "refused" : problemOf(failed), failed.said);
}

/** `label` is a verdict's alone. */
function problemOf({ problem }: GitHubFailed): MergeProblem {
	return problem === "label" ? "failed" : problem;
}
