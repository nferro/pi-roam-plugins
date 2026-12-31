// Coding agents on the board's page: each state's row with what it offers, queueing, answering, the queue's notes, what
// someone without the tick sees, the phone's width, and the Settings that say where agents work, saved on a real server.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ThingPart } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BoardScreen } from "../board-view.tsx";
import { BoardKind, type Queue, type Remains, type Run, type Snapshot, type Workplace } from "../contract.ts";
import { recipeFor } from "../recipes.ts";
import { fakeGh } from "./fake-gh.node.ts";

type Props = Parameters<typeof BoardScreen>[0];

/** When every run here came to its stage. */
const SINCE = Date.now() as Run["since"];
type Call = readonly [method: string, args: unknown];

const issue = (number: number, more: Partial<Snapshot["issues"][number]> = {}): Snapshot["issues"][number] => ({
	number,
	title: `Issue ${number}`,
	url: `https://github.com/acme/app/issues/${number}`,
	labels: ["ready-for-agent"],
	blockedBy: 0,
	...more,
});

const run = (number: number, stage: Run["stage"], more: Partial<Run> = {}): Run => ({
	issue: number,
	stage,
	since: SINCE,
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

const WORKPLACE: Workplace = {
	machine: "mac" as MachineId,
	repository: "/app",
	worktrees: "/wt",
	atOnce: 1,
	setup: "",
	checks: "",
	notes: "",
	model: null,
};

type Given = {
	readonly runs?: readonly Run[];
	readonly queue?: Queue;
	readonly workplace?: Workplace | null;
	readonly may?: boolean;
	readonly snapshot?: Partial<Snapshot>;
	readonly remains?: readonly Remains[];
};

/** The board's view over what is given, as an Editor sees it (`may: false`: a Viewer), and the calls it makes. */
function board(
	issues: Snapshot["issues"],
	{ runs = [], queue, workplace = WORKPLACE, may = true, snapshot, remains = [] }: Given = {},
) {
	const calls: Call[] = [];
	const names = [
		"queueIssue",
		"moveToTop",
		"removeFromQueue",
		"answerRun",
		"stopRun",
		"resumeQueue",
		"dismissLeft",
		"showSession",
	];
	const method = (name: string) => async (args: unknown) => {
		calls.push([name, args]);
		return null;
	};
	// What the view uses of a held board: the hold itself is Pi's, and the real server's tests hold real ones.
	const held = {
		data: {
			repo: "acme/app",
			snapshot: { repo: "acme/app", defaultBranch: "main", issues, pulls: [], epics: [], landed: [], ...snapshot },
			freshness: { asked: 1, checked: Date.now(), problem: "none" },
			triaged: [],
			frozen: false,
			workplace,
			runs,
			queue: queue ?? { paused: 0, left: [] },
			heads: [],
			reviews: [],
			rounds: [],
			merges: [],
			remains,
		},
		can: may ? { code: Object.fromEntries(names.map((name) => [name, method(name)])) } : {},
	} as unknown as Props["held"];
	const route = { value: "todo", replace: () => {} } as unknown as Props["route"];
	return { calls, view: <BoardScreen {...({ held, route } as Props)} /> };
}

/** The row of issue or pull request `number`, and what can be pressed in it. */
const row = (number: number) => document.querySelector<HTMLElement>(`[data-board-row="${number}"]`)!;
const buttons = (number: number) => [...row(number).querySelectorAll("button")].map((one) => one.textContent);
const press = (number: number, name: string) =>
	[...row(number).querySelectorAll("button")].find((one) => one.textContent === name)!;

it("offers to queue a ready issue once the board says where agents work, and says what it builds on", async () => {
	const page = await componentPage();
	const epic = {
		snapshot: { landed: [{ issue: 3, pull: 9, url: "https://github.com/x", branch: "epic/rows", inDefault: false }] },
	};
	const issues = [issue(1), issue(2, { parent: 7 }), issue(3, { parent: 7 }), issue(4, { labels: [] })];
	const none = board(issues, { ...epic, workplace: null });
	page.render(none.view);
	await page.screen.findByRole("link", { name: "#1 Issue 1" });
	assert.equal(page.screen.queryByText("Queue"), null);
	assert.equal(page.screen.queryByText("Builds on epic/rows"), null);
	const { calls, view } = board(issues, epic);
	page.render(view);
	await page.screen.findByText("Builds on epic/rows");
	assert.match(row(2).textContent ?? "", /Builds on epic\/rows/);
	assert.doesNotMatch(row(1).textContent ?? "", /Builds on/);
	assert.equal(page.screen.getAllByText("Queue").length, 2, "for the ready ones alone");
	await page.user.click(page.screen.getByRole("button", { name: "Queue #1" }));
	await waitFor(() => assert.deepEqual(calls, [["queueIssue", { issue: 1 }]]));
});

it("shows the queue in its order, with its ways around", async () => {
	const page = await componentPage();
	const { calls, view } = board([issue(1), issue(2), issue(3)], {
		runs: [run(3, "queued", { answered: true }), run(1, "queued"), run(2, "queued", { halting: true })],
	});
	page.render(view);
	await page.screen.findByRole("heading", { name: "Up next 3" });
	const rows = [...document.querySelectorAll('[data-board-list="next"] [data-board-row]')];
	assert.deepEqual(
		rows.map((one) => one.getAttribute("data-board-row")),
		["3", "1", "2"],
	);
	assert.deepEqual([buttons(3), buttons(1)], [["Remove"], ["Move to top", "Remove"]]);
	assert.match(row(3).textContent ?? "", /Goes on with your answer/);
	assert.match(row(2).textContent ?? "", /last session is being stopped/);
	await page.user.click(press(1, "Move to top"));
	await waitFor(() => assert.equal(calls.length, 1));
	await page.user.click(press(2, "Remove"));
	await waitFor(() =>
		assert.deepEqual(calls, [
			["moveToTop", { issue: 1 }],
			["removeFromQueue", { issue: 2 }],
		]),
	);
});

it("lists what is under way, how long it takes when that is long, and stops it", async () => {
	const page = await componentPage();
	const long = (Date.now() - (3 * 60 + 20) * 60_000) as Run["since"];
	const { calls, view } = board([issue(1), issue(2)], {
		runs: [
			run(1, "preparing", { session: "" as SessionId }),
			run(2, "working", { since: long, base: "epic/rows" }),
			run(9, "working"),
		],
	});
	page.render(view);
	await page.screen.findByRole("heading", { name: "Working now 3" });
	assert.match(row(1).textContent ?? "", /Preparing its worktree/);
	assert.deepEqual([buttons(1), buttons(2)], [["Stop"], ["Open the session", "Stop"]]);
	assert.match(row(2).textContent ?? "", /Builds on epic\/rows.*Working for 3 h 20 min/);
	assert.match(row(9).textContent ?? "", /The issue is closed/);
	assert.doesNotMatch(row(9).textContent ?? "", /Working for/);
	await page.user.click(press(2, "Stop"));
	await waitFor(() => assert.deepEqual(calls, [["stopRun", { issue: 2 }]]));
});

it("puts an agent's question to a person above the pull requests, and sends the answer", async () => {
	const page = await componentPage();
	const asks = { outcome: "decision", question: "Tabs?", options: ["Tabs", "Spaces"], pick: "Tabs: shorter" } as const;
	const blocked = { outcome: "blocked", blocker: "The package is private." } as const;
	const pull = {
		number: 20,
		title: "Pull 20",
		url: "https://github.com/acme/app/pull/20",
		draft: false,
		held: false,
		base: "main",
		conflict: false,
		checks: "passed",
		issues: [],
	} as const;
	const { calls, view } = board([issue(1), issue(2)], {
		runs: [
			run(1, "waiting", { report: { ...asks, options: [...asks.options] } }),
			run(2, "waiting", { report: blocked }),
		],
		snapshot: { pulls: [{ ...pull, issues: [] }] },
	});
	page.render(view);
	await page.screen.findByRole("heading", { name: "Needs you 3" });
	const order = [...document.querySelectorAll("[data-urgent] [data-board-row]")];
	assert.deepEqual(
		order.map((one) => one.getAttribute("data-board-row")),
		["1", "2", "20"],
	);
	assert.match(row(1).textContent ?? "", /Tabs\?.*Spaces.*The agent would take: Tabs: shorter/);
	assert.match(row(2).textContent ?? "", /In the way: The package is private\./);
	const send = press(1, "Send answer");
	assert.equal(send.disabled || send.getAttribute("aria-disabled") === "true", true, "nothing to send yet");
	await page.user.type(row(1).querySelector("textarea")!, "Spaces, please.");
	await page.user.click(send);
	await waitFor(() => assert.deepEqual(calls, [["answerRun", { issue: 1, answer: "Spaces, please.", since: SINCE }]]));
});

it("takes an answer that was begun for one question for no other before that was read", async () => {
	const page = await componentPage();
	const asking = (question: string, since: number) =>
		board([issue(1)], {
			runs: [
				run(1, "waiting", {
					since: since as Run["since"],
					report: { outcome: "decision", question, options: ["A", "B"], pick: "A" },
				}),
			],
		});
	page.render(asking("Tabs?", 5).view);
	await page.screen.findByText("Tabs?");
	// Until someone writes, a newer question is simply the one that is there.
	page.render(asking("Spaces?", 6).view);
	await page.screen.findByText("Spaces?");
	await page.user.type(row(1).querySelector("textarea")!, "Yes.");
	const { calls, view } = asking("Drop the table?", 7);
	page.render(view);
	await page.screen.findByText(/asks something else than when you began to write/);
	assert.deepEqual(buttons(1), ["I read it", "Open the session", "Stop"]);
	await page.user.click(press(1, "I read it"));
	assert.deepEqual([calls, row(1).querySelector("textarea")!.value], [[], "Yes."], "not sent yet, and not lost");
	await page.user.click(press(1, "Send answer"));
	await waitFor(() => assert.deepEqual(calls, [["answerRun", { issue: 1, answer: "Yes.", since: 7 }]]));
});

it("says why a run failed or stalled, and queues it again or lets it go", async () => {
	const page = await componentPage();
	const { calls, view } = board([issue(1), issue(2)], {
		runs: [
			run(1, "failed", { trouble: { step: "setup", detail: "no space left\n2 GB free" }, session: "" as SessionId }),
			run(2, "stalled"),
		],
		queue: {
			paused: 1,
			left: [
				{ issue: 5, why: "pull" },
				{ issue: 6, why: "closed" },
			],
		},
	});
	page.render(view);
	await page.screen.findByText(/queue is paused because #1 failed/);
	await page.screen.findByText("Left the queue: #5 has a pull request. #6 is closed.");
	assert.match(row(1).textContent ?? "", /The setup script failed\.no space left\n2 GB free.*\/wt\/1/);
	assert.match(row(2).textContent ?? "", /stopped without a report/);
	assert.deepEqual(
		[buttons(1), buttons(2)],
		[
			["Queue again", "Dismiss"],
			["Queue again", "Open the session", "Dismiss"],
		],
	);
	await page.user.click(press(1, "Queue again"));
	await waitFor(() => assert.equal(calls.length, 1));
	await page.user.click(press(2, "Dismiss"));
	await waitFor(() => assert.equal(calls.length, 2));
	await page.user.click(page.screen.getByRole("button", { name: "Resume" }));
	await waitFor(() =>
		assert.deepEqual(calls, [
			["queueIssue", { issue: 1 }],
			["stopRun", { issue: 2 }],
			["resumeQueue", {}],
		]),
	);
});

it("links a pull request to the session that made it, with what is left to check, and keeps a stopped run's way back", async () => {
	const page = await componentPage();
	const report = { outcome: "pr", pull: 20, checked: "npm test passed", toCheck: "Try it on a phone." } as const;
	const pull = {
		number: 20,
		title: "Pull 20",
		url: "https://github.com/acme/app/pull/20",
		draft: false,
		held: false,
		base: "main",
		conflict: false,
		checks: "passed",
		issues: [1],
	} as const;
	const { calls, view } = board([issue(1), issue(2)], {
		runs: [run(1, "pr", { report }), run(2, "stopped")],
		snapshot: { pulls: [{ ...pull, issues: [1] }] },
	});
	page.render(view);
	await page.screen.findByRole("link", { name: "#20 Pull 20" });
	assert.match(row(20).textContent ?? "", /Checked: npm test passed.*Still to check: Try it on a phone\./);
	assert.match(row(2).textContent ?? "", /Stopped earlier.*\/wt\/2/);
	assert.deepEqual([buttons(20), buttons(2)], [["Open the session"], ["Open the session", "Queue again"]]);
	await page.user.click(press(20, "Open the session"));
	await waitFor(() => assert.deepEqual(calls, [["showSession", { session: "s1" }]]));
});

it("shows a Viewer all of it with nothing to press", async () => {
	const page = await componentPage();
	const { view } = board([issue(1), issue(2), issue(3), issue(4)], {
		runs: [
			run(1, "waiting", { report: { outcome: "blocked", blocker: "No key." } }),
			run(2, "queued"),
			run(3, "working"),
		],
		queue: { paused: 1, left: [{ issue: 5, why: "pull" }] },
		may: false,
	});
	page.render(view);
	await page.screen.findByText(/No key\./);
	for (const number of [1, 2, 3, 4]) assert.deepEqual(buttons(number), [], `#${number}`);
	assert.equal(document.querySelector("textarea"), null);
	for (const name of ["Resume", "Dismiss"]) assert.equal(page.screen.queryByRole("button", { name }), null);
});

it("fits a phone: no row is wider than the page, and every button can be reached", async () => {
	const page = await componentPage({ viewport: { width: 390, height: 844, phone: true } });
	const long = "x".repeat(120);
	const { view } = board(
		[1, 2, 3, 4, 5].map((number) => issue(number, { title: `Issue ${number} ${long}` })),
		{
			runs: [
				run(1, "waiting", { report: { outcome: "decision", question: long, options: [long, "B"], pick: long } }),
				run(2, "failed", { trouble: { step: "setup", detail: `${long}${long}` }, worktree: `/${long}` }),
				run(3, "working"),
				run(4, "queued", { base: "epic/rows" }),
			],
			queue: { paused: 2, left: [{ issue: 9, why: "notReady" }] },
		},
	);
	page.render(view);
	await page.screen.findByRole("heading", { name: /Up next/ });
	const right = document.documentElement.clientWidth;
	assert.equal(right, 390);
	for (const one of document.querySelectorAll("[data-board-row], [data-board-row] button, textarea, pre")) {
		const box = one.getBoundingClientRect();
		assert.ok(box.left >= 0 && box.right <= right, `${one.tagName} ${box.left} to ${box.right}`);
	}
});

it("says where agents work, as a whole, for those who may use the machine", async () => {
	await fakeGh();
	const page = await componentPage();
	const thing = await page.make(BoardKind, { name: "Issues", input: { repo: "acme/app" } });
	const settings = <ThingPart part="Settings" thing={thing} workspace={page.team} />;
	page.render(settings);
	const { screen, user } = page;
	const save = await screen.findByRole("button", { name: "Save" });
	const off = () => save.hasAttribute("disabled") || save.getAttribute("aria-disabled") === "true";
	assert.equal(off(), true);
	// The models come late, and the freeze once GitHub was read: both move what is around them.
	await waitFor(() => assert.equal(screen.getAllByText("Choose a model").length, 5));
	await screen.findByText("main is frozen");
	await user.click(screen.getByRole("combobox", { name: "Machine" }));
	await user.click(await screen.findByRole("option", { name: "This device" }));
	await waitFor(() => assert.equal(screen.queryByRole("option"), null));
	await user.type(screen.getByLabelText("Repository folder"), "/code/app");
	assert.equal(off(), true, "a folder is missing");
	await user.type(screen.getByLabelText("Worktrees folder"), "/code/wt");
	await user.type(screen.getByLabelText("Setup script"), "npm ci");
	await waitFor(() => assert.equal(off(), false));
	await user.click(save);
	// A team is no project: the server says so, and what was typed stays.
	await screen.findByText(/Coding agents need a project/);
	assert.equal((screen.getByLabelText("Setup script") as HTMLTextAreaElement).value, "npm ci");
	await page.setRole("viewer");
	await screen.findByText("Nobody has said yet where agents work.");
	assert.equal(screen.queryByRole("button", { name: "Save" }), null);
});

it("leads to the settings until someone said where agents work", async () => {
	const page = await componentPage();
	page.render(board([issue(1)], { workplace: null }).view);
	await page.screen.findByRole("button", { name: "Set up" });
	page.render(board([issue(1)], { workplace: null, may: false }).view);
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Set up" }), null));
	page.render(board([issue(1)]).view);
	await page.screen.findByRole("button", { name: "Queue #1" });
	assert.equal(page.screen.queryByRole("button", { name: "Set up" }), null);
});

it("fills in the settings of a repository it knows, for a person to save", async () => {
	await fakeGh();
	const page = await componentPage();
	const recipe = recipeFor("acme/example")!;
	const known = await page.make(BoardKind, { name: "Issues", input: { repo: "acme/example" } });
	page.render(<ThingPart part="Settings" thing={known} workspace={page.team} />);
	const { screen, user } = page;
	await screen.findByText(/^Filled in with the ready-made settings for acme\/example\./);
	const typed = (label: string) => (screen.getByLabelText(label) as HTMLTextAreaElement).value;
	assert.equal(typed("Repository folder"), recipe.repository);
	assert.equal(typed("Worktrees folder"), recipe.worktrees);
	assert.equal(typed("Setup script"), recipe.setup);
	assert.equal(typed("Checks"), recipe.checks);
	assert.equal(typed("Notes for agents"), recipe.notes);
	// No machine here has that name: a person chooses one, and what they change stays theirs.
	const save = screen.getByRole("button", { name: "Save" });
	assert.ok(save.hasAttribute("disabled") || save.getAttribute("aria-disabled") === "true");
	await user.type(screen.getByLabelText("Notes for agents"), "!");
	assert.ok(typed("Notes for agents").includes("!"));
	assert.equal(typed("Notes for agents").replace("!", ""), recipe.notes);
	await page.setRole("viewer");
	await screen.findByText("Nobody has said yet where agents work.");
	assert.equal(document.querySelector("[data-recipe]"), null);
});
