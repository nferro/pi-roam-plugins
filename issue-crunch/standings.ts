// How the sessions a loop follows stand, and the time a call to Pi may take. Triage's loop and the coding agents' share it.
import {
	awaitWithContext,
	type Context,
	isChordError,
	reportError,
	type SessionId,
	sleep,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import type { Desk } from "./desk.ts";
import type { Standing } from "./steps.ts";

/** The longest a call to Pi may take (making a session on a far machine, starting its worker) before it counts as failed. */
const CALL_MS = 3 * 60_000;

/** Since when each session of a loop stands as it does. */
export class Standings {
	readonly #desk: Pick<Desk, "standing">;
	readonly #settleMs: number;
	readonly #ctx: Context;
	readonly #seen = new Map<SessionId, { readonly standing: Standing; readonly since: number }>();

	constructor(desk: Pick<Desk, "standing">, settleMs: number, ctx: Context) {
		this.#desk = desk;
		this.#settleMs = settleMs;
		this.#ctx = ctx;
	}

	/** How `session` stands, taken for busy until it has stood so a moment: the end of a run is reported in steps. */
	async of(session: SessionId): Promise<Standing> {
		let standing: Standing;
		try {
			standing = await bounded((ctx) => this.#desk.standing(session, ctx), this.#ctx);
		} catch (error) {
			if (this.#ctx.abortSignal?.aborted !== true && !this.#seen.has(session)) {
				reportError(`issue-crunch: session ${session} could not be looked at`, error, this.#ctx);
			}
			// Not known: silence decides, as for a session that hangs.
			standing = "busy";
		}
		const last = this.#seen.get(session);
		if (last?.standing !== standing) this.#seen.set(session, { standing, since: Date.now() });
		return this.heldMs(session) >= this.#settleMs ? standing : "busy";
	}

	/** For how long `session` has stood as it does. */
	heldMs(session: SessionId): number {
		return Date.now() - (this.#seen.get(session)?.since ?? Date.now());
	}

	/** Starts anew with `session`: it was told something, or its work is over. */
	forget(session: SessionId): void {
		this.#seen.delete(session);
	}
}

/** Runs `run` with a context that ends after `CALL_MS`. */
export async function bounded<T>(run: (ctx: Context) => Promise<T>, ctx: Context): Promise<T> {
	const { context, cancel } = withCancel(ctx);
	void sleep(CALL_MS, context).then(
		() => cancel(new Error("Pi did not answer in time")),
		() => {},
	);
	try {
		return await awaitWithContext(run(context), context);
	} finally {
		cancel();
	}
}

/** What `error` says, for the person who reads why a run or a review failed. */
export function wordsOf(error: unknown): string {
	const words = error instanceof Error ? error.message : String(error);
	// Pi's own refusals start with the plugin that made them.
	return isChordError(error) ? words.replace(/^[a-z-]+: /, "") : words;
}
