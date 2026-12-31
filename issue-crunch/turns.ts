// Work that must not overlap: one piece at a time for each key, in the order it was asked for.
export class Turns {
	/** The end of the last piece asked for, by its key. */
	readonly #last = new Map<string, Promise<unknown>>();

	/** Runs `work` once all that was asked for `key` before is over, however that went. */
	take<T>(key: string, work: () => Promise<T>): Promise<T> {
		const mine = (this.#last.get(key) ?? Promise.resolve()).then(work, work);
		this.#last.set(key, mine);
		const over = () => {
			if (this.#last.get(key) === mine) this.#last.delete(key);
		};
		mine.then(over, over);
		return mine;
	}
}
