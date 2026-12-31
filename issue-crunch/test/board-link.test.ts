// The link to one issue or pull request on its board, as an agent writes it and as the page reads it; and the board's address.
import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { boardLink, onBoard } from "../board-link.ts";
import { BoardRoute } from "../board-route.ts";
import { BoardKind } from "../contract.ts";

const at = { workspace: ids.workspace("place-1"), board: ids.thing("board-1", BoardKind) };
const GITHUB = "https://github.com/acme/app";

it("is GitHub's own address, with the board after it", () => {
	const issue = boardLink(at, "acme/app", "issues", 12);
	assert.equal(issue, `${GITHUB}/issues/12#board=${at.workspace}/${at.board}`);
	assert.deepEqual(onBoard(issue), { ...at, number: 12 });
	assert.deepEqual(onBoard(boardLink(at, "acme/app", "pull", 34)), { ...at, number: 34 });
});

it("is no other link", () => {
	const end = `#board=${at.workspace}/${at.board}`;
	for (const other of [
		`${GITHUB}/issues/12`,
		`${GITHUB}/issues/12#issuecomment-1`,
		`${GITHUB}/issues/12#board=${at.board}`,
		`${GITHUB}/issues/12${end}/more`,
		`${GITHUB}/issues/12#board=../${at.board}`,
		`${GITHUB}/issues/0${end}`,
		`${GITHUB}/issues${end}`,
		`${GITHUB}/pull/12/files${end}`,
		`https://github.com.example.org/acme/app/issues/12${end}`,
		`http://github.com/acme/app/issues/12${end}`,
		"",
	]) {
		assert.equal(onBoard(other), undefined, other);
	}
});

it("has an address on the board, beside the two ways to see all of it", () => {
	for (const [mode, piece] of [
		["todo", []],
		["epics", ["epics"]],
		[1300, ["1300"]],
	] as const) {
		assert.deepEqual(BoardRoute.format(mode), piece);
		assert.deepEqual(BoardRoute.parse(piece), { value: mode, inner: [] });
	}
	for (const wrong of [["0"], ["012"], ["-1"], ["1.5"], ["12a"], ["12", "13"], ["99999999999"], ["other"]]) {
		assert.equal(BoardRoute.parse(wrong), undefined, wrong.join("/"));
	}
});
