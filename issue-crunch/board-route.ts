// The board view's piece of the address: no segment (by what needs doing), `epics` (by epic), or the number of one issue or pull
// request, which is then shown alone.
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

/** The two ways to see the whole board. */
export type WholeMode = "todo" | "epics";
export type BoardMode = WholeMode | number;

const NUMBER = /^[1-9]\d{0,9}$/;

export const BoardRoute: RouteShape<BoardMode> = {
	parse: ([first, ...rest]) => {
		if (first === undefined) return { value: "todo", inner: [] };
		if (rest.length > 0) return undefined;
		if (first === "epics") return { value: "epics", inner: [] };
		return NUMBER.test(first) ? { value: Number(first), inner: [] } : undefined;
	},
	format: (mode) => (mode === "todo" ? [] : [String(mode)]),
};
