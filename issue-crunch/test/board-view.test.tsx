// The view in a page of a real browser on a real Pi: naming a repository, for an Editor only, and the two ways of drawing
// the rows. Which list a row belongs in is `sections.test.ts`'s. Needs Chrome or Chromium (`CHROMIUM_BIN` names one it
// does not find by itself).
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { ByEpic, ByTodo } from "../board-view.tsx";
import { BoardKind, BoardView, type Snapshot } from "../contract.ts";

it("asks an Editor for a repository, and takes GitHub's address for its name", async () => {
	const page = await componentPage({ as: "editor" });
	page.show(await page.make(BoardKind, { name: "Issues" }), BoardView);
	const field = await page.screen.findByLabelText("GitHub repository");
	const save = page.screen.getByRole("button", { name: "Show its issues" });
	assert.equal(save.hasAttribute("disabled") || save.getAttribute("aria-disabled") === "true", true);
	await page.user.type(field, "https://github.com/acme/app");
	await page.user.click(save);
	await page.screen.findByRole("link", { name: "acme/app" });
});

it("tells a Viewer that no repository is named, with nothing to fill in", async () => {
	const page = await componentPage({ as: "viewer" });
	page.show(await page.make(BoardKind, { name: "Issues" }), BoardView);
	await page.screen.findByText(/follows no repository yet/);
	await waitFor(() => assert.equal(page.screen.queryByLabelText("GitHub repository"), null));
});

const SNAPSHOT: Snapshot = {
	repo: "acme/app",
	defaultBranch: "main",
	issues: [
		{ number: 1, title: "Epic of rows", url: "https://github.com/acme/app/issues/1", labels: [], blockedBy: 0 },
		{
			number: 2,
			title: "Draw rows",
			url: "https://github.com/acme/app/issues/2",
			labels: [],
			blockedBy: 2,
			parent: 1,
		},
		{ number: 3, title: "Old idea", url: "https://github.com/acme/app/issues/3", labels: [], blockedBy: 0 },
	],
	pulls: [],
	epics: [
		{
			number: 1,
			title: "Epic of rows",
			url: "https://github.com/acme/app/issues/1",
			open: true,
			total: 3,
			closed: 1,
		},
	],
	landed: [],
};

it("folds what nobody has to act on, and opens a list on a press", async () => {
	const page = await componentPage();
	page.render(<ByTodo snapshot={SNAPSHOT} />);
	await page.screen.findByText("Nothing needs you right now.");
	assert.equal(page.screen.queryByText(/Draw rows/), null);
	await page.user.click(page.screen.getByRole("button", { name: /Blocked by another issue/ }));
	const row = await page.screen.findByRole("link", { name: "#2 Draw rows" });
	assert.equal(row.getAttribute("href"), "https://github.com/acme/app/issues/2");
	await page.screen.findByText("Waits for 2 open issues");
});

it("shows an epic with its progress and its open issues, and the others under no epic", async () => {
	const page = await componentPage();
	page.render(<ByEpic snapshot={SNAPSHOT} />);
	await page.screen.findByText("1 of 3 closed");
	await page.screen.findByRole("link", { name: "#2 Draw rows" });
	await page.screen.findByRole("heading", { name: /No epic/ });
	await page.screen.findByRole("link", { name: "#3 Old idea" });
});
