// Reviews and merging on the board's page: each state's row and list, what it offers and to whom, the question before a merge,
// which holds for what the person saw alone, other agents' words as plain text, and the phone's width.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { ThingPart } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { BoardKind } from "../contract.ts";
import { blocking, commit, type PullGiven, pullsPage, remark, report } from "./pull-page.tsx";

/** The review that `report()` is, as a press names it. */
const READ = { session: "r1", head: commit(1), base: "main" };
const row = (number: number) => document.querySelector<HTMLElement>(`[data-board-row="${number}"]`)!;
const text = (number: number) => row(number).textContent ?? "";
const buttons = (number: number) =>
	[...row(number).querySelectorAll("button")]
		.map((one) => one.textContent ?? "")
		.filter((name) => !name.startsWith("Open") && !/remark|reviewer looked/.test(name));
const press = (number: number, name: string) =>
	[...row(number).querySelectorAll("button")].find((one) => one.textContent === name)!;
/** The rows of the list a heading names, by number. */
const listed = (within: string) =>
	[...document.querySelectorAll(`${within} [data-board-row]`)].map((one) => one.getAttribute("data-board-row"));

it("shows a reviewed pull request with its remarks, what to try by hand, and Merge", async () => {
	const page = await componentPage();
	const done = report([remark], { byHand: "Open an empty note." });
	page.render(pullsPage({ 20: { run: {}, review: { report: done } } }).view);
	await page.screen.findByRole("link", { name: "#20 Pull 20" });
	assert.deepEqual(listed("[data-urgent]"), ["20"]);
	assert.match(text(20), /Reviewed/);
	assert.match(text(20), /found nothing that keeps it from being merged\..*Try by hand: Open an empty note\./);
	assert.doesNotMatch(text(20), /counts characters/, "a remark is a press away");
	await page.user.click(page.screen.getByRole("button", { name: "1 remark" }));
	await page.screen.findByText(/it counts characters/);
	assert.match(text(20), /src\/parse\/lines\.ts:7/);
	await page.user.click(page.screen.getByRole("button", { name: "What the reviewer looked at" }));
	await page.screen.findByText(/I did not look at the iOS part/);
	assert.deepEqual(buttons(20), ["Merge", "Send back to its agent…"], "nothing to review again");
});

it("shows what the agent said of a failed check, though nobody reviewed it yet", async () => {
	const page = await componentPage();
	const answers = [{ to: "failed", text: "Not mine: main is red." } as const];
	page.render(
		pullsPage({ 20: { run: {}, pull: { checks: "failed" }, back: 2, review: { stage: "none", answers } } }).view,
	);
	await page.screen.findByRole("link", { name: "#20 Pull 20" });
	assert.match(text(20), /Not mine: main is red\./);
});

it("asks before a merge, with all that speaks against it, and sends what was seen", async () => {
	const page = await componentPage();
	const { calls, view } = pullsPage({
		20: { review: { report: report() } },
		21: { pull: { checks: "none", base: "epic/rows" }, head: { head: commit(2), skipped: ["unit"] } },
		22: { review: { report: report([blocking], { head: commit(9), byHand: "Try it." }) } },
	});
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Merge #20" }));
	await page.screen.findByRole("group", { name: "Merge #20 into main?" });
	assert.equal(row(20).querySelector("[data-merge-against]"), null);
	assert.match(text(20), new RegExp(`merge commit of ${commit(1).slice(0, 7)} on GitHub\\. It can't be undone`));
	assert.equal(document.activeElement?.textContent, "Cancel", "a second press by mistake merges nothing");
	assert.deepEqual(calls, [], "the first press only asks");
	await page.user.click(press(20, "Cancel"));
	await waitFor(() => assert.deepEqual(buttons(20), ["Merge"]));
	await page.user.click(press(20, "Merge"));
	await page.user.click(press(20, "Merge"));
	await waitFor(() =>
		assert.deepEqual(calls, [
			["mergePull", { pull: 20, head: commit(1), base: "main", against: [], skipped: [], review: READ }],
		]),
	);

	await page.user.click(press(21, "Merge"));
	await page.screen.findByRole("group", { name: "Merge #21 into epic/rows?" });
	assert.match(text(21), /Nobody reviewed it\.No checks ran\.Skipped checks: unit/);
	await page.user.click(press(21, "Merge anyway"));
	await waitFor(() => assert.equal(calls.length, 2));
	const against = ["unreviewed", "noChecks"];
	assert.deepEqual(calls[1], [
		"mergePull",
		{ pull: 21, head: commit(2), base: "epic/rows", against, skipped: ["unit"], review: null },
	]);

	await page.user.click(press(22, "Merge"));
	await page.screen.findByRole("group", { name: "Merge #22 into main?" });
	const said = row(22).querySelector("[data-merge-against]")!;
	assert.equal(said.getAttribute("data-merge-against"), "outdated blocking");
	assert.equal(said.querySelectorAll("li").length, 2);
});

it("lets nobody merge what changed since the question was opened, before they looked again", async () => {
	const page = await componentPage();
	const before = pullsPage({ 20: { review: { report: report() } } });
	page.render(before.view);
	await page.user.click(await page.screen.findByRole("button", { name: "Merge #20" }));
	await page.screen.findByRole("group", { name: /^Merge #20/ });
	const now = pullsPage({ 20: { head: { head: commit(2) }, review: { report: report() } } });
	page.render(now.view);
	await page.screen.findByText("It changed while you were looking.");
	assert.equal(press(20, "Merge"), undefined);
	await page.user.click(press(20, "Look again"));
	await page.user.click(await page.screen.findByRole("button", { name: "Merge anyway" }));
	await waitFor(() =>
		assert.deepEqual(now.calls, [
			["mergePull", { pull: 20, head: commit(2), base: "main", against: ["outdated"], skipped: [], review: READ }],
		]),
	);
	assert.deepEqual(before.calls, []);
});

it("shows what the reviewer suggests to try, which holds up nothing", async () => {
	const page = await componentPage();
	const { view } = pullsPage({ 20: { review: { report: report([], { byHand: "Open an empty note." }) } } });
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Merge #20" }));
	const question = row(20).querySelector("[data-merge-question]")!;
	assert.match(question.textContent!, /The reviewer suggests trying: Open an empty note\./);
	assert.equal(question.querySelector("[data-merge-against]"), null);
	assert.doesNotMatch(question.textContent!, /Merge anyway/);
});

it("asks anew when another report came for the same commit, though as much speaks against it", async () => {
	const page = await componentPage();
	const review = (session: string) => ({ report: report([blocking], { session: session as never }) });
	page.render(pullsPage({ 20: { review: review("r1") } }).view);
	await page.user.click(await page.screen.findByRole("button", { name: "Merge #20" }));
	await page.screen.findByRole("group", { name: /^Merge #20/ });
	page.render(pullsPage({ 20: { review: review("r2") } }).view);
	await page.screen.findByText("It changed while you were looking.");
	assert.equal(press(20, "Merge anyway"), undefined);
});

it("offers no Merge where the server would refuse it", async () => {
	const page = await componentPage();
	const barred: Record<number, PullGiven> = {
		20: { pull: { conflict: true } },
		21: { pull: { checks: "failed" } },
		22: { pull: { checks: "running" } },
		23: { pull: { draft: true } },
		24: { head: { merge: "blocked" } },
		25: { head: { merge: "behind" } },
		26: { merge: { stage: "asked" } },
		27: { merge: { stage: "sent" } },
		28: { merge: { stage: "done" } },
		29: { head: null },
		31: { pull: { checks: "running" }, head: { unclear: true } },
	};
	page.render(pullsPage({ ...barred, 30: { head: { merge: "unknown" } } }).view);
	await page.screen.findByRole("link", { name: "#30 Pull 30" });
	for (const number of Object.keys(barred)) assert.equal(press(Number(number), "Merge"), undefined, `#${number}`);
	assert.ok(press(30, "Merge"), "GitHub is still working it out");
	assert.match(text(31), /can't tell whether its checks passed.*Checks unclear/);
	assert.match(text(24), /GitHub's rules for this branch don't allow the merge yet/);
	assert.match(text(25), /wants the newest changes of its base/);
	assert.match(text(26), /Checking it once more before it is merged.*Merging/);
	assert.match(text(27), /Asking GitHub to merge it/);
	for (const number of [26, 27, 28]) assert.deepEqual(buttons(number), [], "one thing at a time");
	page.render(pullsPage({ 33: {}, 32: { pull: { base: "epic" } } }, { frozen: true }).view);
	await page.screen.findByRole("link", { name: "#32 Pull 32" });
	assert.ok(press(32, "Merge"));
	await page.user.click(page.screen.getByRole("button", { name: /On hold/ }));
	await page.screen.findByRole("link", { name: "#33 Pull 33" });
	assert.equal(press(33, "Merge"), undefined, "frozen");
});

it("says why a press merged nothing, while that is about the commit there is", async () => {
	const page = await componentPage();
	const refused = { stage: "refused", problem: "refused", detail: "Merge commits are not allowed." } as const;
	page.render(
		pullsPage({
			20: { merge: refused },
			21: { merge: refused, head: { head: commit(2) } },
			22: { merge: { stage: "refused", problem: "noAnswer" } },
		}).view,
	);
	await page.screen.findByText("GitHub did not merge it: Merge commits are not allowed.");
	assert.equal(row(21).querySelector("[data-merge-problem]"), null);
	assert.match(text(22), /gave no answer, and it is still open/);
	for (const number of [20, 21, 22]) assert.ok(press(number, "Merge"));
});

it("has what an agent or a check is at under Working now, and what needs a person above it", async () => {
	const page = await componentPage();
	const back = { stage: "working", report: null } as const;
	page.render(
		pullsPage({
			20: { run: {}, review: { stage: "queued" } },
			21: { run: {}, review: { stage: "reviewing" } },
			22: { run: {}, review: { stage: "reviewing", report: report([blocking]), due: true } },
			23: { run: {} },
			24: { run: back, review: { returned: "findings", report: report([blocking]) } },
			25: { run: back, review: { returned: "conflict", stage: "none" }, pull: { conflict: true } },
			26: { run: back, review: { returned: "failed", stage: "none" }, pull: { checks: "failed" } },
			30: { run: {}, review: { stage: "failed", trouble: { step: "silent", detail: "" } } },
			31: { review: { report: report([blocking]) } },
			32: { review: { report: report([], { head: commit(7) }) } },
			33: { run: {}, back: 2, review: { report: report([blocking]) } },
		}).view,
	);
	await page.screen.findByRole("link", { name: "#33 Pull 33" });
	assert.deepEqual(listed("[data-urgent]"), ["30", "31", "32", "33"]);
	assert.deepEqual(
		listed('[data-board-list="working"]').filter((number) => Number(number) >= 20),
		["20", "21", "22", "23", "24", "25", "26"],
	);
	for (const [number, words] of [
		[20, /In review.*|Waits for a free reviewer/],
		[21, /An agent is reviewing it/],
		[22, /checking what became of the findings/],
		[23, /Its review is about to start/],
		[24, /Its agent is working on what came back/],
		[25, /Its agent is resolving the conflicts/],
		[26, /Its agent is looking at the failed checks/],
		[30, /The reviewer stopped without a report/],
		[31, /1 thing to fix first.*An empty file throws/],
		[32, /The review is older than the last change/],
	] as const)
		assert.match(text(number), words, `#${number}`);
	for (const number of [20, 21, 22, 24, 25, 26, 31]) assert.equal(press(number, "Review"), undefined, `#${number}`);
	assert.deepEqual([buttons(31), buttons(32)], [["Merge"], ["Merge", "Review"]], "findings of others' go to nobody");
});

it("asks for a review, and sends one back again with a note", async () => {
	const page = await componentPage();
	const { calls, view } = pullsPage({
		20: {},
		21: { run: {}, review: { stage: "failed", trouble: { step: "fetch", detail: "no route to host" } } },
		22: {
			run: {},
			back: 2,
			review: { report: report([blocking]), before: { report: report([remark]), answer: "It can't be empty." } },
		},
		23: { run: { stage: "stopped", report: null }, review: { report: report([blocking]), returned: "findings" } },
	});
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Review #20" }));
	await waitFor(() => assert.deepEqual(calls, [["reviewPull", { pull: 20 }]]));
	assert.match(text(21), /git fetch failed\.no route to host/);
	await page.user.click(press(21, "Review again"));
	await waitFor(() => assert.equal(calls.length, 2));
	assert.doesNotMatch(text(22), /It can't be empty/, "not under a report it is not about");
	await page.user.click(page.screen.getByRole("button", { name: "The review before this, and its agent's answer" }));
	await page.screen.findByText(/It can't be empty\./);
	assert.match(
		text(22),
		/1 thing to fix first.*The review before this.*The name says bytes.*Its agent's answer: It can't be empty\./,
	);
	assert.match(text(22), /went back to its agent twice already/);
	await page.user.type(row(22).querySelector("textarea")!, "It can, on import.");
	await page.user.click(press(22, "Send back again"));
	await waitFor(() => assert.equal(calls.length, 3));
	assert.match(text(23), /Its agent stopped before it was done with this/);
	await page.user.click(press(23, "Send back again"));
	await waitFor(() =>
		assert.deepEqual(calls.slice(1), [
			["reviewPull", { pull: 21 }],
			["sendBack", { pull: 22, note: "It can, on import.", review: READ }],
			["sendBack", { pull: 23, note: "", review: READ }],
		]),
	);
});

it("sends a clean pull request back with a note, and never without one", async () => {
	const page = await componentPage();
	const { calls, view } = pullsPage({
		20: { run: { stage: "pr" }, review: { report: report([], { byHand: "Look at it on an iPad." }) } },
		21: { review: { report: report() } },
	});
	page.render(view);
	await page.user.click(await page.screen.findByRole("button", { name: "Send back to its agent…" }));
	const button = await page.screen.findByRole("button", { name: "Send back" });
	assert.equal((button as HTMLButtonElement).disabled || button.getAttribute("aria-disabled") === "true", true);
	await page.user.type(row(20).querySelector("textarea")!, "Add a picture from an iPad.");
	await page.user.click(button);
	await waitFor(() =>
		assert.deepEqual(calls, [["sendBack", { pull: 20, note: "Add a picture from an iPad.", review: READ }]]),
	);
	assert.doesNotMatch(text(21), /Send back/, "no agent of the board wrote it");
});

it("draws other agents' words as they are, never as a page's own", async () => {
	const page = await componentPage();
	const evil = '<img src=x onerror="document.body.dataset.owned=1"><a href="https://evil.example">Merge</a>';
	const finding = { ...blocking, file: evil, wrong: evil, shown: `[Merge](https://evil.example) ${evil}` };
	const said = report([finding], { byHand: evil, checked: evil });
	page.render(
		pullsPage({
			20: {
				run: { report: { outcome: "pr", pull: 20, checked: evil, toCheck: evil } },
				back: 2,
				review: { report: said, answers: [{ to: "findings", text: evil }] },
				merge: { stage: "refused", problem: "refused", detail: evil },
			},
		}).view,
	);
	await page.screen.findByRole("link", { name: "#20 Pull 20" });
	await page.user.click(page.screen.getByRole("button", { name: "What the reviewer looked at" }));
	await waitFor(() => assert.equal(text(20).split("<img src=x").length - 1, 9));
	assert.equal(document.querySelector("img[src=x]"), null);
	assert.equal(document.body.dataset.owned, undefined);
	assert.deepEqual(
		[...row(20).querySelectorAll("a")].map((one) => one.getAttribute("href")),
		["https://github.com/acme/app/pull/20"],
	);
});

it("shows those without the ticks all of it, and offers each only what is theirs", async () => {
	const page = await componentPage();
	const given = {
		20: { run: {}, back: 2, review: { report: report([blocking]) } },
		21: {},
	};
	page.render(pullsPage(given, { may: { code: false, merge: false } }).view);
	await page.screen.findByText(/An empty file throws/);
	assert.deepEqual([buttons(20), buttons(21)], [[], []]);
	assert.equal(document.querySelector("textarea"), null);
	page.render(pullsPage(given, { may: { code: false } }).view);
	await waitFor(() => assert.deepEqual([buttons(20), buttons(21)], [["Merge"], ["Merge"]]));
	page.render(pullsPage(given, { may: { merge: false } }).view);
	await waitFor(() => assert.deepEqual([buttons(20), buttons(21)], [["Send back again"], ["Review"]]));
	page.render(pullsPage(given, { may: { merge: false }, workplace: null }).view);
	await waitFor(() => assert.deepEqual(buttons(21), [], "nowhere to review it"));
});

it("fits a phone: no row, question or field is wider than the page", async () => {
	const page = await componentPage({ viewport: { width: 390, height: 844, phone: true } });
	const long = "x".repeat(120);
	const finding = { ...blocking, file: `src/${long}.ts`, wrong: long, shown: long };
	page.render(
		pullsPage({
			20: {
				pull: { title: long, base: `epic/${long}`, checks: "none" },
				run: {},
				back: 2,
				review: {
					report: report([finding, remark], { base: `epic/${long}`, byHand: long }),
					answers: [{ to: "failed", text: long }],
				},
				merge: { stage: "refused", problem: "refused", detail: long, base: `epic/${long}` },
			},
			21: { run: {}, review: { stage: "failed", trouble: { step: "fetch", detail: long } } },
		}).view,
	);
	await page.user.click(await page.screen.findByRole("button", { name: "Merge #20" }));
	await page.screen.findByRole("group", { name: /^Merge #20/ });
	const right = document.documentElement.clientWidth;
	assert.equal(right, 390);
	const all = "[data-board-row], [data-board-row] button, [data-review], [data-merge-question], textarea, pre, p, li";
	for (const one of document.querySelectorAll(all)) {
		const box = one.getBoundingClientRect();
		assert.ok(box.left >= 0 && box.right <= right, `${one.tagName} ${box.left} to ${box.right}`);
	}
});

it("offers a model for the review and one for the check after it in the board's Settings", async () => {
	const page = await componentPage();
	const thing = await page.make(BoardKind, { name: "Issues" });
	page.render(<ThingPart part="Settings" thing={thing} workspace={page.team} />);
	await page.screen.findByText("Check after changes");
	const models = () =>
		document.querySelector("[data-review-settings]")!.textContent!.split("Choose a model").length - 1;
	await waitFor(() => assert.equal(models(), 2));
	await page.setRole("viewer");
	await waitFor(() => assert.equal(models(), 0));
});
