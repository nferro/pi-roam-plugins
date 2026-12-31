// One issue or pull request alone on the board's page, as a link in an answer opens it: what is there of one that is open, one with
// a pull request and one that isn't on the board, that it all can be pressed there, and that nothing is folded or too wide for a phone.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { HostedView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BoardKind, BoardView, type Remains, type Run, type Snapshot, type Triaged } from "../contract.ts";
import { fakeGh } from "./fake-gh.node.ts";
import { blocking, commit, pullsPage, remark, report } from "./pull-page.tsx";

const PHONE = { width: 390, height: 844, phone: true };

const issue = (number: number, more: Partial<Snapshot["issues"][number]> = {}): Snapshot["issues"][number] => ({
	number,
	title: `Issue ${number}`,
	url: `https://github.com/acme/app/issues/${number}`,
	labels: ["ready-for-agent"],
	blockedBy: 0,
	...more,
});
const snapshotOf = (...issues: Snapshot["issues"]): Snapshot => ({
	repo: "acme/app",
	defaultBranch: "main",
	issues,
	pulls: [],
	epics: [],
	landed: [],
});
const run = (number: number, stage: Run["stage"], more: Partial<Run> = {}): Run => ({
	issue: number,
	stage,
	since: Date.now() as Run["since"],
	session: `s${number}` as SessionId,
	base: "main",
	branch: `crunch/${number}`,
	worktree: `/wt/${number}`,
	answered: false,
	halting: false,
	report: null,
	trouble: null,
	...more,
});

const shown = () => [...document.querySelectorAll("[data-board-row]")].map((one) => one.getAttribute("data-board-row"));
const headings = () => [...document.querySelectorAll("h2")].map((one) => one.textContent);
const assertFits = () => {
	const { scrollWidth, clientWidth } = document.documentElement;
	assert.ok(scrollWidth <= clientWidth, "nothing is wider than a phone");
	assert.equal(document.querySelectorAll("[aria-expanded]").length, 0, "nothing is folded away");
};

it("shows an open issue alone, can queue it, and leads to the whole board", async () => {
	const page = await componentPage({ viewport: PHONE });
	const { calls, view } = pullsPage({}, { at: 1, data: { snapshot: snapshotOf(issue(1), issue(2)) } });
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Queue #1" }));
	await waitFor(() => assert.deepEqual(calls, [["queueIssue", { issue: 1 }]]));
	assert.deepEqual(shown(), ["1"]);
	assert.equal(
		page.screen.getByRole("link", { name: "#1 Issue 1" }).getAttribute("href"),
		"https://github.com/acme/app/issues/1",
	);
	assertFits();
	await page.user.click(page.screen.getByRole("button", { name: "Whole board" }));
	await waitFor(() => assert.deepEqual(calls.at(-1), ["go", "todo"]));
});

it("has what triage found of it, and starts triage on it alone", async () => {
	const page = await componentPage({ viewport: PHONE });
	const look = { confidence: "high", evidence: "Merged in #7.", session: "t1" as SessionId } as const;
	const judged = (number: number) =>
		({
			issue: number,
			stage: "judged",
			chosen: "first",
			first: { ...look, verdict: "done" },
			second: null,
			own: null,
			trouble: "none",
			problem: "none",
			session: "" as SessionId,
		}) as unknown as Triaged;
	const { calls, view } = pullsPage(
		{},
		{
			at: 1,
			may: { triage: true },
			data: { snapshot: snapshotOf(issue(1, { labels: [] }), issue(2)), triaged: [judged(1), judged(2)] },
		},
	);
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Triage 1 issue" }));
	await waitFor(() => assert.deepEqual(calls, [["startTriage", { issues: [1] }]]));
	const results = [...document.querySelectorAll("[data-triage-result]")];
	assert.deepEqual(
		results.map((one) => one.getAttribute("data-triage-result")),
		["1"],
	);
	assert.match(results[0]?.textContent ?? "", /Merged in #7/);
	assertFits();
});

it("takes the answer to its agent's question", async () => {
	const page = await componentPage({ viewport: PHONE });
	const asks = { outcome: "decision", question: "Tabs?", options: ["Tabs", "Spaces"], pick: "Tabs" } as const;
	const one = run(1, "waiting", { report: { ...asks, options: [...asks.options] } });
	const { calls, view } = pullsPage(
		{},
		{ at: 1, data: { snapshot: snapshotOf(issue(1), issue(2)), runs: [one, run(2, "working")] } },
	);
	page.render(view);
	await page.user.type(await page.screen.findByLabelText("Your answer"), "Tabs");
	await page.user.click(page.screen.getByRole("button", { name: "Send answer" }));
	await waitFor(() => assert.deepEqual(calls, [["answerRun", { issue: 1, answer: "Tabs", since: one.since }]]));
	assert.deepEqual(shown(), ["1"]);
	assertFits();
});

it("shows an issue with its pull request, whose review is in the open and which can be merged there", async () => {
	const page = await componentPage({ viewport: PHONE });
	const review = { report: report([remark]) };
	const { calls, view } = pullsPage({ 20: { run: {}, review }, 21: {} }, { at: 10 });
	page.render(view);
	await page.screen.findByText("The work on it goes on in its pull request.");
	assert.deepEqual([shown(), headings()], [["20"], ["Its pull request"]]);
	assert.equal(document.querySelectorAll("[data-board-issue='10']").length, 1);
	assert.equal(page.screen.queryByRole("button", { name: /Queue/ }), null);
	page.screen.getByText(remark.wrong);
	page.screen.getByText(/I did not look at the iOS part/);
	page.screen.getByLabelText("What should it change or add?");
	assertFits();
	await page.user.click(page.screen.getByRole("button", { name: "Merge #20" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Merge" }));
	await waitFor(() => assert.equal(calls.length, 1));
	assert.equal(calls[0]?.[0], "mergePull");
	assert.equal((calls[0]?.[1] as { head: string }).head, commit(1));
});

it("shows a pull request with its issue, and what is left of it on the machine", async () => {
	const page = await componentPage({ viewport: PHONE });
	const left = {
		issue: 10,
		orphan: "",
		repo: "acme/app",
		pull: 20,
		worktree: "/wt/10",
		branch: "crunch/10",
		stage: "idle",
		why: [{ kind: "openPull", count: 1, names: [], detail: "20" }],
		checkedAt: 0,
		mayCheck: true,
		mayThrow: false,
	} as unknown as Remains;
	const { view } = pullsPage(
		{ 20: { run: {}, review: { report: report([blocking]) } } },
		{ at: 20, data: { remains: [left, { ...left, issue: 77, pull: 0 }] } },
	);
	page.render(view);
	await page.screen.findByText(blocking.wrong);
	assert.deepEqual([shown(), headings()], [["20"], ["Its issue", "Left on the machine"]]);
	assert.equal(document.querySelectorAll("[data-board-issue='10']").length, 1);
	assert.deepEqual(
		[...document.querySelectorAll("[data-remains]")].map((one) => one.getAttribute("data-remains")),
		["10"],
	);
	assertFits();
});

it("says so when it isn't on the board, with its link to GitHub", async () => {
	const page = await componentPage({ viewport: PHONE });
	const at = Date.now() as never;
	const data = { snapshot: snapshotOf(issue(1)), merged: [{ pull: 34, at }] };
	page.render(pullsPage({}, { at: 12, data }).view);
	await page.screen.findByText("#12 is not on the board. It is closed or merged, or the board has not seen it yet.");
	const link = page.screen.getByRole("link", { name: "#12 on GitHub" });
	assert.equal(link.getAttribute("href"), "https://github.com/acme/app/issues/12");
	assert.deepEqual(shown(), []);
	page.screen.getByRole("button", { name: "Whole board" });
	assertFits();
	page.render(pullsPage({}, { at: 34, data }).view);
	await page.screen.findByText("#34 is merged.");
});

it("says why its queue waits, only where that is about it", async () => {
	const page = await componentPage({ viewport: PHONE });
	const data = {
		snapshot: snapshotOf(issue(1), issue(2), issue(3)),
		runs: [run(1, "failed", { trouble: { step: "setup", detail: "no space" } }), run(2, "queued")],
		queue: { paused: 1, left: [] },
	};
	page.render(pullsPage({}, { at: 2, data }).view);
	await page.screen.findByRole("button", { name: "Resume" });
	page.render(pullsPage({}, { at: 3, data }).view);
	await page.screen.findByRole("link", { name: "#3 Issue 3" });
	assert.equal(page.screen.queryByRole("button", { name: "Resume" }), null);
});

it("shows one of a real board at its address, also to a Viewer, who can press nothing on it", async () => {
	await fakeGh();
	const page = await componentPage({ viewport: PHONE });
	const thing = await page.make(BoardKind, { name: "Issues", input: { repo: "acme/app" } });
	const moves: unknown[] = [];
	const target = { kind: "thing", workspace: page.team, thing } as const;
	const onPiece = (...move: unknown[]) => moves.push(move);
	page.render(<HostedView target={target} view={BoardView} piece={["4"]} onPiece={onPiece} />);
	await page.screen.findByRole("button", { name: "Triage 1 issue" });
	await page.setRole("viewer");
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Triage 1 issue" }), null));
	assert.deepEqual(shown(), ["4"]);
	await page.user.click(page.screen.getByRole("button", { name: "Whole board" }));
	await waitFor(() => assert.deepEqual(moves, [[[], "push"]]));
});
