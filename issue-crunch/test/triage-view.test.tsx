// Triage on the page: picking issues, what the agents found, and the very comment a close posts, shown before the press
// that posts it. The parts draw a board given to them, whose calls are written down; one case asks the real server.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ThingPart } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BoardScreen } from "../board-view.tsx";
import { BoardKind, BoardView, type Judged, type Snapshot, type Triaged } from "../contract.ts";
import { fakeGh } from "./fake-gh.node.ts";

type Props = Parameters<typeof BoardScreen>[0];
type Call = readonly [method: string, args: unknown];

const issue = (number: number, labels: string[] = []) => ({
	number,
	title: `Issue ${number}`,
	url: `https://github.com/acme/app/issues/${number}`,
	labels,
	blockedBy: 0,
});

const snapshot = (issues: Snapshot["issues"]): Snapshot => ({
	repo: "acme/app",
	defaultBranch: "trunk",
	issues,
	pulls: [],
	epics: [],
	landed: [],
});

const judged = (more: Partial<Judged>): Judged => ({
	verdict: "ready",
	evidence: "Settled in the last comment.",
	confidence: "high",
	session: "s1" as SessionId,
	...more,
});

const triaged = (number: number, more: Partial<Triaged>): Triaged => ({
	issue: number,
	stage: "judged",
	first: null,
	second: null,
	trouble: "none",
	session: "" as SessionId,
	chosen: "first",
	problem: "none",
	own: null,
	...more,
});

/**
 * The board's view over what is given, as an Editor sees it (`may: false`: a Viewer), and the calls it makes. `pulls`: its
 * pull requests, the default branch frozen.
 */
function board(issues: Snapshot["issues"], triage: readonly Triaged[] = [], may = true, pulls?: Snapshot["pulls"]) {
	const calls: Call[] = [];
	const method = (name: string) => async (args: unknown) => {
		calls.push([name, args]);
		return null;
	};
	const methods = ["checkTriage", "startTriage", "applyVerdict", "applyOwnVerdict", "dismissVerdict", "showSession"];
	// What the view uses of a held board: the hold itself is Pi's, and the real server's tests hold real ones.
	const held = {
		data: {
			repo: "acme/app",
			snapshot: { ...snapshot(issues), pulls: pulls ?? [] },
			freshness: { asked: 1, checked: Date.now(), problem: "none" },
			triaged: triage,
			frozen: pulls !== undefined,
			workplace: null,
			runs: [],
			queue: { paused: 0, left: [] },
			heads: [],
			reviews: [],
			rounds: [],
			merges: [],
			remains: [],
		},
		can: may
			? {
					triage: Object.fromEntries(methods.map((name) => [name, method(name)])),
					freeze: { setFrozen: method("setFrozen") },
				}
			: {},
	} as unknown as Props["held"];
	const route = { value: "todo", replace: () => {} } as unknown as Props["route"];
	return { calls, view: <BoardScreen {...({ held, route } as Props)} /> };
}

it("picks issues, one by one or a whole list, and sends them to triage", async () => {
	const page = await componentPage();
	const { calls, view } = board(
		[issue(1, ["ready-for-agent"]), issue(2, ["ready-for-agent"]), issue(3), issue(4), issue(5)],
		[triaged(4, { stage: "judging" })],
	);
	page.render(view);
	const { screen, user } = page;
	assert.equal(screen.queryAllByRole("checkbox").length, 0, "nothing to pick before Triage…");
	await user.click(await screen.findByRole("button", { name: "Triage…" }));
	await user.click(await screen.findByRole("checkbox", { name: "Pick #2 Issue 2" }));
	await screen.findByRole("button", { name: "Triage 1 issue" });
	// The folded list as a whole, but for the one that is being judged.
	await user.click(screen.getByRole("checkbox", { name: "Pick all in Not triaged" }));
	await screen.findByRole("button", { name: "Triage 3 issues" });
	await user.click(screen.getByRole("button", { name: /Not triaged/ }));
	await screen.findByText("Being judged");
	const busy = await screen.findByRole("checkbox", { name: "Pick #4 Issue 4" });
	assert.equal(busy.getAttribute("aria-disabled") ?? String(busy.hasAttribute("disabled")), "true");
	await user.click(screen.getByRole("button", { name: "Triage 3 issues" }));
	await waitFor(() => assert.equal(screen.queryAllByRole("checkbox").length, 0));
	assert.deepEqual(calls, [
		["checkTriage", {}],
		["startTriage", { issues: [2, 3, 5] }],
	]);
});

it("picks 40 at most, and lets go of all of them with Cancel", async () => {
	const page = await componentPage();
	const { calls, view } = board(Array.from({ length: 45 }, (_, at) => issue(at + 1, ["ready-for-agent"])));
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Triage…" }));
	await page.user.click(await page.screen.findByRole("checkbox", { name: "Pick all in Ready to start" }));
	await page.screen.findByRole("button", { name: "Triage 40 issues" });
	await page.screen.findByText("40 issues are the most at once.");
	await page.user.click(page.screen.getByRole("button", { name: "Cancel" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Triage…" }));
	await page.screen.findByRole("button", { name: "Triage issues" });
	assert.deepEqual(
		calls.map(([name]) => name),
		["checkTriage", "checkTriage"],
	);
});

it("lists the results above everything, a close with the comment it posts, word for word", async () => {
	const page = await componentPage();
	const { calls, view } = board(
		[issue(1), issue(2, ["ready-for-agent"]), issue(3)],
		[
			triaged(1, {
				first: judged({ verdict: "done", evidence: "Fixed in abc123." }),
				second: judged({ verdict: "done", evidence: "abc123 is in trunk.", session: "s2" as SessionId }),
			}),
			triaged(3, { stage: "stalled", trouble: "stalled", session: "s3" as SessionId }),
		],
	);
	page.render(view);
	await page.screen.findByRole("heading", { name: /Triage results 2/ });
	const headings = page.screen.getAllByRole("heading", { level: 2 }).map((one) => one.textContent?.trim());
	assert.match(headings[0] ?? "", /^Triage results/);
	const shown = document.querySelector('[data-triage-result="1"] [data-comment]')?.textContent;
	assert.equal(shown, "Closing as completed: the work is in `trunk`.\n\nFixed in abc123.");
	await page.screen.findByText(/A second look agreed: abc123 is in trunk\./);
	await page.screen.findByText("The session stopped without a verdict.");
	assert.deepEqual(calls, [], "nothing is posted by looking");
	await page.user.click(page.screen.getByRole("button", { name: "Close as completed" }));
	await waitFor(() => assert.equal(calls.length, 1));
	assert.deepEqual(calls[0], ["applyVerdict", { issue: 1, look: "first", verdict: "done", comment: shown }]);
});

it("offers to copy the results, once there are any", async () => {
	const page = await componentPage();
	const { view } = board([issue(1), issue(2)], [triaged(1, { first: judged({}) }), triaged(2, { stage: "judging" })]);
	page.render(view);
	await page.screen.findByRole("button", { name: "Copy results" });
	page.render(board([issue(2)], [triaged(2, { stage: "judging" })]).view);
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Copy results" }), null));
});

it("shows both looks when they differ, each with its own button", async () => {
	const page = await componentPage();
	const { calls, view } = board(
		[issue(1)],
		[
			triaged(1, {
				first: judged({ verdict: "obsolete", evidence: "The screen is gone." }),
				second: judged({ verdict: "decision", evidence: "It moved.", question: "Keep it?", confidence: "low" }),
			}),
		],
	);
	page.render(view);
	await page.screen.findByText("The two looks came to different verdicts.");
	await page.screen.findByRole("button", { name: "Close as not planned" });
	await page.screen.findByText(/Keep it\?/);
	await page.user.click(page.screen.getByRole("button", { name: "Label ready-for-human" }));
	await waitFor(() => assert.equal(calls.length, 1));
	assert.deepEqual(calls[0], ["applyVerdict", { issue: 1, look: "second", verdict: "decision", comment: "" }]);
	await page.user.click(page.screen.getByRole("button", { name: "Dismiss" }));
	await waitFor(() => assert.deepEqual(calls[1], ["dismissVerdict", { issue: 1 }]));
});

it("shows a Viewer the results with nothing to press, and an applied decision on its row", async () => {
	const page = await componentPage();
	const { view } = board(
		[issue(1), issue(2, ["ready-for-human"])],
		[
			triaged(1, { first: judged({}) }),
			triaged(2, { stage: "applied", first: judged({ verdict: "decision", question: "Tabs or windows?" }) }),
		],
		false,
	);
	page.render(view);
	await page.screen.findByText("Settled in the last comment.");
	for (const name of ["Triage…", "Label ready-for-agent", "Dismiss", "Open the session"]) {
		assert.ok(page.screen.queryByRole("button", { name }) === null, name);
	}
	await page.user.click(page.screen.getByRole("button", { name: /Marked for a person/ }));
	await page.screen.findByText("Tabs or windows?");
	await page.screen.findByText("Decision");
});

const pull = (number: number, base: string): Snapshot["pulls"][number] => ({
	number,
	title: `Pull ${number}`,
	url: `https://github.com/acme/app/pull/${number}`,
	draft: false,
	held: false,
	base,
	conflict: false,
	checks: "passed",
	issues: [],
});

it("says that the default branch is frozen, on the rows it holds back too, and lets those who may end it", async () => {
	const page = await componentPage();
	const pulls = [pull(10, "trunk"), pull(11, "epic/rows")];
	const { calls, view } = board([], [], true, pulls);
	page.render(view);
	await page.screen.findByText("trunk is frozen. Pull requests into it wait until someone unfreezes it.");
	await page.screen.findByRole("link", { name: "#11 Pull 11" });
	assert.equal(page.screen.queryByRole("link", { name: "#10 Pull 10" }), null, "nobody has to act on it");
	await page.user.click(page.screen.getByRole("button", { name: /On hold/ }));
	await page.screen.findByText("Pull request into trunk, trunk is frozen");
	await page.screen.findByText("Frozen");
	await page.user.click(page.screen.getByRole("button", { name: "Unfreeze" }));
	await waitFor(() => assert.deepEqual(calls, [["setFrozen", { frozen: false }]]));
	page.render(board([], [], false, pulls).view);
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Unfreeze" }), null));
	await page.screen.findByText(/trunk is frozen\. Pull/);
});

it("says that the default branch is open, and lets those who may freeze it at once", async () => {
	const page = await componentPage();
	const { calls, view } = board([]);
	page.render(view);
	await page.screen.findByText("trunk is open: pull requests may be merged into it.");
	await page.user.click(page.screen.getByRole("button", { name: "Freeze" }));
	await waitFor(() => assert.deepEqual(calls, [["setFrozen", { frozen: true }]]));
	page.render(board([], [], false).view);
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Freeze" }), null));
	await page.screen.findByText("trunk is open: pull requests may be merged into it.");
});

/** Picks `verdict` in the form for a person's own. */
async function pickVerdict(page: Awaited<ReturnType<typeof componentPage>>, verdict: string): Promise<void> {
	await page.user.click(page.screen.getByRole("combobox", { name: "Verdict" }));
	await page.user.click(await page.screen.findByRole("option", { name: verdict }));
	await waitFor(() => assert.equal(page.screen.queryByRole("option"), null));
}

it("takes a person's own verdict: its text follows the verdict until it is edited, and the comment is shown", async () => {
	const page = await componentPage();
	const found = judged({ verdict: "decision", evidence: "Two ways are open.", question: "Tabs or windows?" });
	const { calls, view } = board([issue(1)], [triaged(1, { first: found })]);
	page.render(view);
	const { screen, user } = page;
	await user.click(await screen.findByRole("button", { name: "Change verdict…" }));
	const text = () => document.querySelector("textarea")!;
	assert.equal(text().value, "Tabs or windows?");
	assert.equal(document.activeElement, screen.getByRole("combobox", { name: "Verdict" }));
	assert.equal(screen.getAllByRole("button", { name: "Label ready-for-human" }).length, 1, "one press, the form's");
	await pickVerdict(page, "Duplicate");
	assert.equal(text().value, "Two ways are open.", "a close is posted with the evidence");
	const press = () => document.querySelector<HTMLButtonElement>('[data-own-verdict] [type="submit"]')!;
	const off = () => press().disabled || press().getAttribute("aria-disabled") === "true";
	await screen.findByText("Enter the number of the issue that covers this one.");
	assert.equal(off(), true);
	await user.type(screen.getByLabelText("Number of the other issue"), "1");
	await screen.findByText(/can't be a duplicate of itself/);
	assert.equal(off(), true);
	await user.type(screen.getByLabelText("Number of the other issue"), "2");
	await user.type(text(), " Really.");
	const typed = text().value;
	assert.match(typed, /Really\./);
	await pickVerdict(page, "Done");
	assert.equal(text().value, typed, "edited: it stays");
	await pickVerdict(page, "Duplicate");
	const comment = `Closing as not planned: #12 covers this.\n\n${typed.trim()}`;
	assert.equal(document.querySelector("[data-own-verdict] [data-comment]")?.textContent, comment);
	assert.deepEqual(calls, []);
	assert.equal(press().textContent, "Close as not planned");
	await user.click(press());
	const sent = { issue: 1, verdict: "duplicate", evidence: typed.trim(), duplicateOf: 12, comment };
	await waitFor(() => assert.deepEqual(calls, [["applyOwnVerdict", sent]]));
	await waitFor(() => assert.equal(document.querySelector("[data-own-verdict]"), null));
});

it("leaves everything as it was on Cancel", async () => {
	const page = await componentPage();
	const { calls, view } = board([issue(1)], [triaged(1, { first: judged({}) })]);
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Change verdict…" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Cancel" }));
	const again = await page.screen.findByRole("button", { name: "Change verdict…" });
	await waitFor(() => assert.equal(document.activeElement, again));
	assert.equal(document.querySelector("[data-own-verdict]"), null);
	assert.deepEqual(calls, []);
});

it("offers a verdict where triage came to none", async () => {
	const page = await componentPage();
	const { calls, view } = board([issue(1)], [triaged(1, { stage: "failed", trouble: "failed" })]);
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Set a verdict…" }));
	await pickVerdict(page, "On hold");
	await page.user.click(page.screen.getByRole("button", { name: "Keep on hold" }));
	const sent = { issue: 1, verdict: "hold", evidence: "", comment: "" };
	await waitFor(() => assert.deepEqual(calls, [["applyOwnVerdict", sent]]));
});

it("shows a person's verdict that GitHub refused as theirs, with a way to try again, and keeps the agents'", async () => {
	const page = await componentPage();
	const own = { verdict: "done", evidence: "Shipped in 2.1." } as const;
	const { calls, view } = board(
		[issue(1)],
		[triaged(1, { first: judged({}), chosen: "own", own, problem: "denied" })],
	);
	page.render(view);
	await page.screen.findByText("A person's verdict");
	await page.screen.findByText(/may not change issues here/);
	await page.screen.findByText("Settled in the last comment.");
	assert.equal(
		page.screen.queryByRole("button", { name: "Label ready-for-agent" }),
		null,
		"theirs is the one that counts",
	);
	await page.user.click(page.screen.getByRole("button", { name: "Try again" }));
	const comment = "Closing as completed: the work is in `trunk`.\n\nShipped in 2.1.";
	await waitFor(() => assert.deepEqual(calls, [["applyOwnVerdict", { issue: 1, ...own, comment }]]));
});

it("has the freeze in the board's Settings, named after the branch, for those who may", async () => {
	await fakeGh();
	const page = await componentPage();
	const thing = await page.make(BoardKind, { name: "Issues", input: { repo: "acme/app" } });
	page.render(
		<>
			<ThingPart part="Settings" thing={thing} workspace={page.team} />
			<ThingPart part={BoardView} thing={thing} workspace={page.team} />
		</>,
	);
	await page.user.click(await page.screen.findByRole("switch", { name: /main is frozen/ }));
	await page.screen.findByText(/main is frozen\. Pull requests/);
	await page.user.click(await page.screen.findByRole("button", { name: "Unfreeze" }));
	await waitFor(() => assert.equal(page.screen.queryByText(/main is frozen\. Pull requests/), null));
	await page.user.click(await page.screen.findByRole("button", { name: "Freeze" }));
	await page.screen.findByText(/main is frozen\. Pull requests/);
	await waitFor(() =>
		assert.equal(page.screen.getByRole("switch", { name: /main is frozen/ }).getAttribute("aria-checked"), "true"),
	);
});

it("offers a model for each look in the board's Settings, to those who may triage", async () => {
	const page = await componentPage();
	const thing = await page.make(BoardKind, { name: "Issues" });
	page.render(<ThingPart part="Settings" thing={thing} workspace={page.team} />);
	await page.screen.findByText("Second look");
	await waitFor(() => assert.equal(page.screen.getAllByText("Choose a model").length, 4));
	await page.setRole("viewer");
	await waitFor(() => assert.equal(page.screen.queryAllByText("Choose a model").length, 0));
});

it("says that triage needs a project before anyone picks an issue", async () => {
	await fakeGh();
	const page = await componentPage();
	page.show(await page.make(BoardKind, { name: "Issues", input: { repo: "acme/app" } }), BoardView);
	await page.user.click(await page.screen.findByRole("button", { name: "Triage…" }));
	await page.screen.findByText(/Triage needs a project/);
	assert.equal(page.screen.queryAllByRole("checkbox").length, 0);
});
