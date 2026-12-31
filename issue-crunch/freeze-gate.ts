// The freeze in its two places: the boards' store owns it, and a gate beside the presses keeps merges out, as no transaction
// reads both stores. One change at a time for each board, so that the two say the same after every one of them.
import type { Context, Reference } from "@earendil-works/pi-roam/v1";
import type { CodingStore } from "./coding-store.ts";
import type { BoardId } from "./contract.ts";
import type { BoardStore } from "./store.ts";
import { Turns } from "./turns.ts";

type Stores = {
	readonly boards: Reference<typeof BoardStore>;
	readonly coding: Reference<typeof CodingStore>;
};

export class FreezeGate {
	readonly #turns = new Turns();

	/** Runs `work`, which changes `board`'s freeze or gate, while nothing else does. */
	alone<T>(board: BoardId, work: () => Promise<T>): Promise<T> {
		return this.#turns.take(board, work);
	}

	/** Switches the freeze of `board`. The gate closes first and opens last, so nothing slips through in between. */
	set({ boards, coding }: Stores, board: BoardId, frozen: boolean, ctx: Context): Promise<void> {
		return this.alone(board, async () => {
			if (frozen) await coding.gate({ board, frozen }, ctx);
			await boards.freeze({ board, frozen }, ctx);
			if (!frozen) await coding.gate({ board, frozen }, ctx);
		});
	}

	/** Has the gate of `board` say what its freeze does, as after a switch that was cut short in the middle. */
	follow({ boards, coding }: Stores, board: BoardId, ctx: Context): Promise<void> {
		return this.alone(board, async () => {
			const [frozen = false] = (await boards.freezes.one.page({ board }, 1, ctx)).items;
			const [gate = false] = (await coding.gates.one.page({ board }, 1, ctx)).items;
			if (gate !== frozen) await coding.gate({ board, frozen }, ctx);
		});
	}
}
