// What is left on the machines, on the board's page: the folded list with each reason, "Check again", the question before
// something is thrown away with all that would be lost, names of a repository as plain text, and the phone's width.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { BoardScreen } from "../board-view.tsx";
import type { Loss, Remains, Run } from "../contract.ts";
import { because, WHYS, type Why } from "../keep-rules.ts";

type Props = Parameters<typeof BoardScreen>[0];
type Call = readonly [method: string, args: unknown];

const PATH = "/Volumes/Data/Home/AppSupport/issue-crunch/worktrees/app";
const BRANCH = "crunch/7-fix-the-parser";

const SEEN = Date.now() as Loss["at"];

const left = (issue: number, more: Partial<Remains> = {}): Remains => ({
	issue,
	orphan: "",
	repo: "acme/app",
	worktree: `${PATH}/${issue}`,
	branch: BRANCH,
	pull: 50,
	stage: "idle",
	why: [],
	checkedAt: (Date.now() - 3 * 60 * 60_000) as Remains["checkedAt"],
	mayCheck: true,
	mayThrow: true,
	...more,
});
const LOSS: Loss = {
	worktree: `${PATH}/7`,
	branch: BRANCH,
	commit: "c".repeat(40),
	print: "p1",
	at: SEEN,
	lost: [
		because("commits", "", ["1a2b3c4 half of it"]),
		because(
			"changed",
			"",
			Array.from({ length: 25 }, (_, at) => `src/${at}.ts`),
		),
		because("ignored", "", ["marketing/x-campaign/ledger.csv"]),
	],
	bars: [],
};

/** The board's view with `remains` left, as an Editor sees it (`may: false`: a Viewer), and the calls it makes. */
function board(
	remains: readonly Remains[],
	{ loss = LOSS, taken = "taken", may = true, runs = [], route: mode = "todo", refusal, blind = false }: Given = {},
) {
	const calls: Call[] = [];
	const method = (name: string, value: unknown) => async (args: unknown) => {
		calls.push([name, args]);
		if (name === refusal) throw new Error("refused");
		return value;
	};
	const issue = (number: number) => ({
		number,
		title: `Issue ${number}`,
		url: `https://github.com/acme/app/issues/${number}`,
		labels: [],
		blockedBy: 0,
	});
	const held = {
		data: {
			repo: "acme/app",
			snapshot: blind
				? null
				: { repo: "acme/app", defaultBranch: "main", issues: [7, 8].map(issue), pulls: [], epics: [], landed: [] },
			freshness: { asked: 1, checked: Date.now(), problem: blind ? "failed" : "none" },
			triaged: [],
			frozen: false,
			workplace: null,
			runs,
			queue: { paused: 0, left: [] },
			heads: [],
			reviews: [],
			rounds: [],
			merges: [],
			remains,
		},
		can: may
			? {
					code: {
						checkRemains: method("checkRemains", null),
						lookAtRemains: method("lookAtRemains", loss),
						throwAway: method("throwAway", taken),
						forgetRun: method("forgetRun", null),
						dismissRemains: method("dismissRemains", null),
					},
				}
			: {},
	} as unknown as Props["held"];
	const route = { value: mode, replace: () => {} } as unknown as Props["route"];
	return { calls, view: <BoardScreen {...({ held, route } as Props)} /> };
}
type Given = {
	readonly loss?: Loss;
	/** What the server says of a press. */
	readonly taken?: "taken" | "old";
	readonly may?: boolean;
	readonly runs?: readonly Run[];
	readonly route?: "todo" | "epics";
	readonly refusal?: string;
	/** Nothing was read from GitHub yet. */
	readonly blind?: boolean;
};

const row = (issue: number) => document.querySelector<HTMLElement>(`[data-remains="${issue}"]`)!;
const text = (issue: number) => row(issue).textContent ?? "";
const buttons = (within: HTMLElement) => [...within.querySelectorAll("button")].map((one) => one.textContent);

/** Opens the folded list on `page`. */
async function open(page: Awaited<ReturnType<typeof componentPage>>, count: number): Promise<void> {
	await page.user.click(await page.screen.findByRole("button", { name: `Left on the machine ${count}` }));
	await waitFor(() => assert.equal(document.querySelectorAll("[data-remains]").length, count));
}

it("lists what is left, folded, with the issue, the path and why in plain words, in both ways to group", async () => {
	const page = await componentPage();
	const remains = [
		left(7, { why: [because("changed", "", ["a.ts", "b.ts"])] }),
		left(9, { why: [because("commits", "50", ["1a2b3c4 more"])] }),
		left(10, { why: [because("ignored", "", ["marketing/x-campaign/ledger.csv"])] }),
		left(11, { stage: "removing", mayCheck: false, mayThrow: false }),
		left(12, { repo: "acme/site", orphan: "o1", why: [because("unmerged")], checkedAt: 0 as Remains["checkedAt"] }),
	];
	for (const route of ["todo", "epics"] as const) {
		page.render(board([], { route }).view);
		await waitFor(() =>
			assert.equal(document.querySelector('[data-board-list="remains"]'), null, "nothing, no list"),
		);
		page.render(board(remains, { route }).view);
		await page.screen.findByRole("button", { name: "Left on the machine 5" });
		assert.equal(document.querySelector("[data-remains]"), null, "folded");
		await open(page, 5);
	}
	assert.match(text(7), new RegExp(`^#7 Issue 7Its worktree is ${PATH}/7`));
	assert.match(text(7), /2 files not committed:a\.tsb\.ts/);
	assert.match(text(7), /Checked 3 h ago/);
	assert.match(text(9), /1 commit that its pull request #50 doesn't have:1a2b3c4 more/);
	assert.match(text(10), /ignored file the board doesn't know:marketing\/x-campaign\/ledger\.csv/);
	assert.match(text(11), /Its worktree is being removed/);
	assert.match(text(12), /^#12 in acme\/site/);
	assert.doesNotMatch(text(12), /Checked/);
	assert.equal(row(12).querySelector("a")?.href, "https://github.com/acme/site/issues/12");
	assert.deepEqual([buttons(row(7)), buttons(row(11))], [["Check again", "Throw away…"], []]);
});

it("lists what is left of another repository though GitHub can't be read for this one", async () => {
	const page = await componentPage();
	page.render(board([left(12, { repo: "acme/site", orphan: "o1" })], { blind: true }).view);
	await open(page, 1);
	assert.match(text(12), /^#12 in acme\/site/);
	assert.deepEqual(buttons(row(12)), ["Check again", "Throw away…"]);
});

it("has words for every reason, and shows what a program said and commands as they are", async () => {
	const page = await componentPage();
	const said = "/wt/7\nrm -r '/wt/7'";
	const all: Why[] = WHYS.map((kind) => because(kind, said, ["one", "two"]));
	page.render(board([left(7, { why: all })]).view);
	await open(page, 1);
	for (const kind of WHYS) {
		const line = row(7).querySelector(`[data-why="${kind}"]`)!;
		const words = line.firstChild?.textContent ?? "";
		assert.ok(words.length > 15 && !words.includes("why_"), `${kind}: ${words}`);
		assert.doesNotMatch(words, /—|undefined/, kind);
	}
	assert.equal(row(7).querySelector('[data-why="broken"] pre')?.textContent, said);
});

it("shows names from a repository as plain text", async () => {
	const page = await componentPage();
	const evil = '<img src=x onerror="document.title=1">';
	page.render(board([left(7, { why: [because("changed", "", [evil, "a\u202egnp.exe"])] })]).view);
	await open(page, 1);
	assert.equal(row(7).querySelector("img"), null);
	assert.ok(text(7).includes(evil));
	assert.ok(text(7).includes("a\uFFFDgnp.exe"));
});

it("checks again, and throws away only what was shown, after a second press", async () => {
	const page = await componentPage();
	const { calls, view } = board([left(7), left(12, { orphan: "o1", repo: "acme/site" })]);
	page.render(view);
	await open(page, 2);
	const { screen, user } = page;
	await user.click(screen.getByRole("button", { name: "Check again what #7 left" }));
	await waitFor(() => assert.deepEqual(calls, [["checkRemains", { issue: 7, orphan: "" }]]));
	await user.click(screen.getByRole("button", { name: "Throw away what #7 left" }));
	await screen.findByRole("group", { name: "Throw away the work on #7?" });
	const question = row(7).querySelector<HTMLElement>("[data-throw-question]")!;
	const words = question.textContent ?? "";
	assert.ok(words.includes(`the folder ${PATH}/7 and the branch ${BRANCH}`));
	assert.match(words, /This would be lost:1 commit not on GitHub:1a2b3c4 half of it25 files not committed:/);
	assert.equal(question.querySelectorAll('[data-why="changed"] li').length, 20);
	assert.match(words, /and 5 more/);
	assert.match(words, /ledger\.csv/);
	assert.equal(document.activeElement?.textContent, "Cancel", "Enter deletes nothing");
	assert.equal(calls.length, 2, "it only looked");
	await user.click(screen.getByRole("button", { name: "Cancel" }));
	await waitFor(() => assert.equal(document.querySelector("[data-throw-question]"), null));
	assert.equal(calls.length, 2);
	await user.click(screen.getByRole("button", { name: "Throw away what #12 left" }));
	await user.click(await screen.findByRole("button", { name: "Throw it all away" }));
	const { commit, print, at } = LOSS;
	await waitFor(() => assert.deepEqual(calls.at(-1), ["throwAway", { issue: 12, orphan: "o1", commit, print, at }]));
	await waitFor(() => assert.equal(document.querySelector("[data-throw-question]"), null));
});

it("says when nothing would be lost, and offers no press for what can't go", async () => {
	const page = await componentPage();
	page.render(board([left(7)], { loss: { ...LOSS, lost: [] } }).view);
	await open(page, 1);
	await page.user.click(page.screen.getByRole("button", { name: "Throw away what #7 left" }));
	await page.screen.findByText(/^Nothing would be lost/);
	assert.deepEqual(buttons(row(7).querySelector("fieldset")!), ["Throw away", "Cancel"]);
	await page.user.click(page.screen.getByRole("button", { name: "Cancel" }));
	const bars = [because("inner", "", [`${PATH}/7/.tmp/other`])];
	page.render(board([left(7)], { loss: { ...LOSS, print: "", lost: [], bars } }).view);
	await page.user.click(await page.screen.findByRole("button", { name: "Throw away what #7 left" }));
	await page.screen.findByText(/can't be thrown away from here/);
	assert.match(text(7), /Another worktree is inside its folder:.*\.tmp\/other/);
	assert.deepEqual(buttons(row(7).querySelector("fieldset")!), ["Cancel"]);
});

it("shows what is there now when what was shown got too old for a press, and removes nothing", async () => {
	const page = await componentPage();
	const { calls, view } = board([left(7)], { taken: "old" });
	page.render(view);
	await open(page, 1);
	await page.user.click(page.screen.getByRole("button", { name: "Throw away what #7 left" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Throw it all away" }));
	await page.screen.findByText(/more than 10 minutes old, so nothing was removed/);
	assert.deepEqual(
		calls.map(([name]) => name),
		["lookAtRemains", "throwAway", "lookAtRemains"],
	);
	assert.ok(page.screen.getByRole("button", { name: "Throw it all away" }), "a press on that is a new one");
});

it("offers to check again, but not to throw away, what a removal left halfway", async () => {
	const page = await componentPage();
	page.render(board([left(7, { stage: "removing", mayThrow: false, why: [because("broken", "/wt/7")] })]).view);
	await open(page, 1);
	assert.deepEqual(buttons(row(7)), ["Check again"]);
});

it("says for a day that a branch stays, though nothing is left to do, and lets go of that when it was read", async () => {
	const page = await componentPage();
	const told = { stage: "told", orphan: "o1", mayCheck: false, mayThrow: false } as const;
	const { calls, view } = board([left(7, { ...told, why: [because("branchStays", BRANCH)] })]);
	page.render(view);
	await open(page, 1);
	assert.ok(text(7).includes(`Its branch ${BRANCH} is still there`));
	assert.doesNotMatch(text(7), /Its worktree is \//);
	assert.deepEqual(buttons(row(7)), ["Dismiss"]);
	await page.user.click(page.screen.getByRole("button", { name: "Dismiss" }));
	await waitFor(() => assert.deepEqual(calls, [["dismissRemains", { issue: 7, orphan: "o1" }]]));
});

it("forgets what is on a machine that is gone, after saying that all of it stays there", async () => {
	const page = await componentPage();
	const why = [because("noMachine")];
	const { calls, view } = board([left(7, { why }), left(8)], { loss: { ...LOSS, print: "", lost: [], bars: why } });
	page.render(view);
	await open(page, 2);
	assert.deepEqual(buttons(row(7)), ["Check again", "Forget…"]);
	await page.user.click(page.screen.getByRole("button", { name: "Forget what #7 left" }));
	await page.screen.findByRole("group", { name: "Forget the work on #7?" });
	assert.ok(text(7).includes(`The folder ${PATH}/7 and the branch ${BRANCH} stay there as they are`));
	assert.deepEqual([document.activeElement?.textContent, calls], ["Cancel", []]);
	await page.user.click(page.screen.getByRole("button", { name: "Forget it" }));
	await waitFor(() => assert.deepEqual(calls, [["forgetRun", { issue: 7, orphan: "" }]]));
	// The same where the look before a removal finds that out.
	await page.user.click(page.screen.getByRole("button", { name: "Throw away what #8 left" }));
	await page.screen.findByRole("group", { name: "Forget the work on #8?" });
	assert.equal(page.screen.queryByRole("button", { name: /Throw it/ }), null);
});

it("keeps the question open with why when the press is refused", async () => {
	const page = await componentPage();
	page.render(board([left(7)], { refusal: "throwAway" }).view);
	await open(page, 1);
	await page.user.click(page.screen.getByRole("button", { name: "Throw away what #7 left" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Throw it all away" }));
	await waitFor(() =>
		assert.ok(
			row(7).querySelector("fieldset [role=alert], fieldset [data-error-line]") !== null ||
				/refused|wrong/i.test(text(7)),
		),
	);
	assert.ok(row(7).querySelector("fieldset"));
});

it("offers it on the row of a run that failed or was stopped as well, with what came of a press", async () => {
	const page = await componentPage();
	const run = (issue: number, stage: Run["stage"]): Run => ({
		issue,
		stage,
		since: Date.now() as Run["since"],
		session: `s${issue}` as SessionId,
		base: "main",
		branch: BRANCH,
		worktree: `${PATH}/${issue}`,
		answered: false,
		halting: false,
		report: null,
		trouble: null,
	});
	const remains = [
		left(7, { why: [because("unmerged"), because("different")] }),
		left(8, { why: [because("unmerged")] }),
	];
	const { calls, view } = board(remains, { runs: [run(7, "stalled"), run(8, "stopped")] });
	page.render(view);
	await page.screen.findByText("The agent stopped without a report.");
	const board7 = document.querySelector<HTMLElement>('[data-board-row="7"]')!;
	assert.match(board7.textContent ?? "", /Nothing was removed: it is not what you were shown any more/);
	assert.doesNotMatch(board7.textContent ?? "", /No pull request of it was merged/, "the row says that itself");
	await page.user.click(page.screen.getByRole("button", { name: "Throw away what #7 left" }));
	await page.user.click(await page.screen.findByRole("button", { name: "Throw it all away" }));
	await waitFor(() => assert.equal(calls.at(-1)?.[0], "throwAway"));
});

it("shows a Viewer all of it with nothing to press", async () => {
	const page = await componentPage();
	page.render(board([left(7, { why: [because("locked")] })], { may: false }).view);
	await open(page, 1);
	assert.match(text(7), /git worktree lock/);
	assert.deepEqual(buttons(row(7)), []);
});

it("fits a phone: nothing is wider than the page, and every button can be reached", async () => {
	const page = await componentPage({ viewport: { width: 390, height: 844, phone: true } });
	const long = `${"very-long-folder-name/".repeat(9)}${"x".repeat(120)}.txt`;
	const lost = [because("changed", "", [long, long]), because("commits", "", [`1a2b3c4 ${long}`])];
	const why = [because("broken", `/${long}\nrm -r '/${long}'`), because("ignored", "", [long])];
	page.render(board([left(7, { worktree: `/${long}`, why })], { loss: { ...LOSS, worktree: `/${long}`, lost } }).view);
	await open(page, 1);
	await page.user.click(page.screen.getByRole("button", { name: "Throw away what #7 left" }));
	await page.screen.findByRole("button", { name: "Throw it all away" });
	const right = document.documentElement.clientWidth;
	assert.equal(right, 390);
	for (const one of document.querySelectorAll("[data-remains], [data-remains] :is(button, li, pre, p, fieldset)")) {
		const box = one.getBoundingClientRect();
		assert.ok(box.left >= 0 && box.right <= right, `${one.tagName} ${box.left} to ${box.right}`);
	}
	assert.ok(document.documentElement.scrollWidth <= right);
});
