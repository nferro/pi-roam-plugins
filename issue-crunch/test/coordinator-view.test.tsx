// The coordinator on the page: the button in the board's head that opens the session the server answers, the words when there can
// be none, and the way to start afresh in the Settings.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ThingPart } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BoardKind, BoardView } from "../contract.ts";
import { CoordinatorButton, CoordinatorSettings } from "../coordinator-view.tsx";
import { fakeGh } from "./fake-gh.node.ts";

type Props = Parameters<typeof CoordinatorSettings>[0];

/** A held board whose server answers `answer` for its coordinator, and the calls it gets. */
function holding(answer: WorkspaceId, { may = true, coordinator = "" }: { may?: boolean; coordinator?: string } = {}) {
	const calls: [string, unknown][] = [];
	const method = (name: string) => async (args: unknown) => {
		calls.push([name, args]);
		return answer as string as SessionId;
	};
	const code = { openCoordinator: method("openCoordinator"), renewCoordinator: method("renewCoordinator") };
	return { calls, held: { data: { coordinator }, can: may ? { code } : {} } as unknown as Props["held"] };
}

it("opens the session that the server answers", async () => {
	const page = await componentPage();
	const { calls, held } = holding(page.team);
	page.render(<CoordinatorButton held={held} />);
	await page.user.click(await page.screen.findByRole("button", { name: "Coordinator" }));
	await waitFor(() => assert.ok(page.moves.some(({ to }) => to.includes(page.team))));
	assert.deepEqual(calls, [["openCoordinator", {}]]);
});

it("starts afresh from the Settings, naming the one it takes the place of", async () => {
	const page = await componentPage();
	const { calls, held } = holding(page.team, { coordinator: "s1" });
	page.render(<CoordinatorSettings held={held} readOnly={false} />);
	await page.screen.findByText(/changes nothing: what needs you/);
	await page.user.click(await page.screen.findByRole("button", { name: "Start afresh" }));
	await waitFor(() => assert.ok(page.moves.some(({ to }) => to.includes(page.team))));
	assert.deepEqual(calls, [["renewCoordinator", { seen: "s1" }]]);
});

it("offers to start afresh only where there is one, to those who may", async () => {
	const page = await componentPage();
	page.render(<CoordinatorSettings held={holding(page.team).held} readOnly={false} />);
	await page.screen.findByText(/This board has none yet/);
	assert.equal(page.screen.queryByRole("button"), null);
	page.render(
		<CoordinatorSettings held={holding(page.team, { may: false, coordinator: "s1" }).held} readOnly={false} />,
	);
	await waitFor(() => assert.equal(page.screen.queryByText(/This board has none yet/), null));
	assert.equal(page.screen.queryByRole("button"), null);
});

it("is in the head of a real board for an Editor, says why there can be none, and is not there for a Viewer", async () => {
	await fakeGh();
	const page = await componentPage({ viewport: { width: 390, height: 844, phone: true } });
	const thing = await page.make(BoardKind, { name: "Issues", input: { repo: "acme/app" } });
	page.render(<ThingPart part={BoardView} thing={thing} workspace={page.team} />);
	await page.user.click(await page.screen.findByRole("button", { name: "Coordinator" }));
	// A team is no project.
	await page.screen.findByText(/The coordinator needs a project: this board lives in none/);
	const { scrollWidth, clientWidth } = document.documentElement;
	assert.ok(scrollWidth <= clientWidth, "nothing is wider than a phone");
	await page.setRole("viewer");
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Coordinator" }), null));
});
