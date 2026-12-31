// The looks at GitHub: one loop on the server, running whether or not anyone has a board open, that looks at each board's
// repository every two minutes and at once when asked. One look at a time, so a Pi with many boards never sends GitHub a
// burst.
import {
	type Context,
	contribute,
	epochNow,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	sleep,
	until,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { CodingStore } from "./coding-store.ts";
import type { Problem } from "./contract.ts";
import { type GitHub, GitHubFailed, type Look, lookAt } from "./github.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { type BoardRow, BoardStore } from "./store.ts";
import { TriageStore } from "./triage-store.ts";

const EVERY_MS = 2 * 60_000;

/** After GitHub's rate limit refused a look: looking again at once would only be refused again. */
const LIMITED_MS = 15 * 60_000;

/** Boards one Pi looks after; more than a person makes. */
export const BOARDS_MAX = 500;

/** When the next look at `row` is due (epoch milliseconds; `Infinity`: it names no repository). */
export function dueAt({ repo, freshness: { asked, checked, problem } }: BoardRow): number {
	if (repo === "") return Number.POSITIVE_INFINITY;
	if (problem === "limited") return checked + LIMITED_MS;
	return asked > checked ? 0 : checked + EVERY_MS;
}

/** Starts the loop on `host`, looking through `github`. */
export function serveLooks(host: FacetHost<PiRoamPrincipal>, github: GitHub): void {
	contribute(host, issueCrunchPlugin.id("looks"), (self) => {
		const store = self.get(BoardStore, {});
		const triage = self.get(TriageStore, {});
		const coding = self.get(CodingStore, {});
		const boards = self.liveQuery(store.boards.all, {}, { first: BOARDS_MAX });
		self.onLive(async (ctx) => {
			while (ctx.abortSignal?.aborted !== true) {
				const seen = boards.value;
				const next = seen.rows.reduce<BoardRow | undefined>(
					(first, row) => (first === undefined || dueAt(row) < dueAt(first) ? row : first),
					undefined,
				);
				const wait = next === undefined ? Number.POSITIVE_INFINITY : dueAt(next) - Date.now();
				if (next !== undefined && wait <= 0) {
					await look(next, { store, triage, coding }, github, ctx);
					// The row as the look left it, or the loop would take it for due still.
					await changed(boards, seen, 10_000, ctx);
				} else {
					await changed(boards, seen, wait, ctx);
				}
			}
		});
	});
}

/** Waits until `watched` moved on from `seen`, `ms` passed, or `ctx` ended. */
export async function changed<T>(
	watched: Parameters<typeof until<T>>[0],
	seen: T,
	ms: number,
	ctx: Context,
): Promise<void> {
	const { context, cancel } = withCancel(ctx);
	const moved = until(watched, (value) => value !== seen, context).then(() => {});
	const passed = Number.isFinite(ms) ? [sleep(ms, context)] : [];
	// Whichever loses is cancelled below and rejects: nobody waits for it any more.
	await Promise.race([moved, ...passed].map((one) => one.catch(() => {})));
	cancel();
}

/** What a look is recorded in. */
type Stores = {
	readonly store: Reference<typeof BoardStore>;
	readonly triage: Reference<typeof TriageStore>;
	readonly coding: Reference<typeof CodingStore>;
};

/** Looks at `row`'s repository once and records what came of it. */
async function look(row: BoardRow, { store, triage, coding }: Stores, github: GitHub, ctx: Context): Promise<void> {
	const { board, repo } = row;
	const { asked } = row.freshness;
	const since = epochNow();
	let found: Look | null = null;
	let problem: Problem = "none";
	try {
		found = await lookAt(repo, github, ctx);
	} catch (error) {
		if (ctx.abortSignal?.aborted === true) return;
		problem = error instanceof GitHubFailed ? lookProblem(error.problem) : "failed";
		if (!(error instanceof GitHubFailed)) reportError(`issue-crunch: the look at ${repo} failed`, error, ctx);
	}
	try {
		const kept = found === null ? null : { ...found, heads: [...found.heads] };
		await store.looked({ board, repo, asked, since, found: kept, problem }, ctx);
		if (found !== null) {
			const open = found.snapshot.issues.map(({ number, labels }) => ({ number, labels }));
			await triage.seen({ board, repo, since, open }, ctx);
			await coding.seen({ board, repo, open: open.map(({ number }) => number) }, ctx);
			const pulls = found.snapshot.pulls.map(({ number }) => number);
			await coding.mergesSeen({ board, repo, since, pulls, whole: found.whole }, ctx);
		}
	} catch (error) {
		if (ctx.abortSignal?.aborted !== true) reportError(`issue-crunch: ${repo}'s look was not kept`, error, ctx);
	}
}

/** A request's problem as a look says it: what only a write runs into is a failure like any other. */
function lookProblem(problem: GitHubFailed["problem"]): Problem {
	return problem === "denied" || problem === "label" ? "failed" : problem;
}
