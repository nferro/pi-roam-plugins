// A link to one issue or pull request on its board, as agents write it in an answer: GitHub's own address, with the board after
// the `#`. An agent can't know under which host name a person uses Pi, so it can't write the board's address itself. The page
// reads this one and goes to the board (`board-links.tsx`); anywhere else, as in a text pasted elsewhere, it opens GitHub, which
// takes no notice of its end. Pure.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { BoardId } from "./contract.ts";

/** A board, by the place it lives in. */
export type BoardAt = { readonly workspace: WorkspaceId; readonly board: BoardId };

/** What such a link ends with. */
export const boardEnd = ({ workspace, board }: BoardAt): string => `#board=${workspace}/${board}`;

export function boardLink(at: BoardAt, repo: string, kind: "issues" | "pull", number: number): string {
	return `https://github.com/${repo}/${kind}/${number}${boardEnd(at)}`;
}

const LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/([1-9]\d{0,9})#board=([\w-]+)\/([\w-]+)$/;

/** What `href` names on a board; `undefined`: it is another link. */
export function onBoard(href: string): (BoardAt & { readonly number: number }) | undefined {
	const [, number, workspace, board] = LINK.exec(href) ?? [];
	if (number === undefined) return undefined;
	// Ids from a text: whoever follows them is let in on the board or not, as with any address.
	return { number: Number(number), workspace: workspace as WorkspaceId, board: board as BoardId };
}
