// Has a link to an issue on a board (`board-link.ts`) lead to that board, in every answer the page shows. The answer names no host,
// as the agent can't know it: the page puts in its own address, just before anyone can follow the link. From there on it is like any
// other link within Pi: a press moves the page, and a new tab, a copied address and Back work as they do elsewhere.
import { useLinks } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { onBoard } from "./board-link.ts";
import { BoardRoute } from "./board-route.ts";
import { BoardView } from "./contract.ts";

/** What comes before a link is followed or its address is read: the pointer or the focus on it. A press by code has only its click. */
const BEFORE = ["pointerover", "pointerdown", "focusin", "click"] as const;

/** Lives as long as the page, and draws nothing. */
export function BoardLinks() {
	const links = useLinks();
	useEffect(() => {
		const lead = (event: Event) => {
			const link = event.composedPath().find((one) => one instanceof HTMLAnchorElement);
			const at = link === undefined ? undefined : onBoard(link.href);
			if (link === undefined || at === undefined) return;
			const { workspace, board, number } = at;
			link.href = links.href(
				{ kind: "thing", workspace, thing: board },
				{ kind: "view", view: BoardView, piece: BoardRoute.format(number) },
			);
			// An answer's links open a tab of their own, which Pi's own never do.
			link.removeAttribute("target");
		};
		// Before the page's own listener, which follows links to its own addresses.
		for (const name of BEFORE) document.addEventListener(name, lead, true);
		return () => {
			for (const name of BEFORE) document.removeEventListener(name, lead, true);
		};
	}, [links]);
	return null;
}
