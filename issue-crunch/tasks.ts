// The work a loop has under way: one task at a time for each run or review, beside the others, as a fetch or a setup script
// may take minutes. The coding agents' loop and the reviews' share it.
import { type Context, reportError, withCancel } from "@earendil-works/pi-roam/v1";

/** A task under way. `context` ends with the loop, or by `cancel`. */
export type Task = { readonly context: Context; readonly cancel: (why: Error) => void };

/** A step whose run or review was ended meanwhile: whatever it was at no longer counts. */
export class Superseded extends Error {}

export class Tasks {
	readonly #ctx: Context;
	readonly #retryMs: number;
	readonly #running = new Map<string, Promise<void>>();
	/** When one whose last task threw gets its next, so that what stays broken is not tried, and told, all the time. */
	readonly #again = new Map<string, number>();

	constructor(ctx: Context, retryMs: number) {
		this.#ctx = ctx;
		this.#retryMs = retryMs;
	}

	/** Whether `key` has no task under way, and none that just threw. */
	isFree(key: string): boolean {
		return !this.#running.has(key) && (this.#again.get(key) ?? 0) <= Date.now();
	}

	/** Runs `work` as the one task of `key`, called `what` in a report; with one under way, that goes on instead. */
	start(key: string, what: string, work: (task: Task) => Promise<void>): void {
		if (!this.isFree(key)) return;
		const { context, cancel } = withCancel(this.#ctx);
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#running.set(key, promise);
		work({ context, cancel })
			.then(() => this.#again.delete(key))
			.catch((error: unknown) => {
				if (error instanceof Superseded || context.abortSignal?.aborted === true) return;
				this.#again.set(key, Date.now() + this.#retryMs);
				reportError(`issue-crunch: ${what} could not go on`, error, this.#ctx);
			})
			.finally(() => {
				this.#running.delete(key);
				cancel();
				resolve();
			});
	}

	/** Waits for every task: the loop is over, and their context with it. */
	async over(): Promise<void> {
		await Promise.all(this.#running.values());
	}
}
