// A link in the coordinator's answer, pressed: a real Pi, its whole page in a browser, a real session whose model answers from a
// script, and the board. A full page, as only that has the app's own transcript, the listener that follows links, and the way from an
// address to what it shows; and as the same answer has to work on every host name Pi has.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, type OpenedPage, openPage, owner, PHONE, within } from "@earendil-works/pi-roam/v1/testing";
import { boardLink } from "../board-link.ts";
import { type BoardId, BoardKind } from "../contract.ts";
import { fakeGh } from "./fake-gh.node.ts";
import { opusProvider } from "./opus.node.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let page: OpenedPage;
let board: BoardId;
let session: string;

before(async () => {
	await fakeGh();
	const opus = opusProvider();
	page = await openPage({ plugins: [ROOT, opus.root], as: owner, viewport: PHONE }, context);
	const { server, as } = page;
	// Removed with all of the tests' own (`staged.ts`).
	const folder = ids.folder(mkdtempSync(join(tmpdir(), "issue-crunch-project-")));
	const by = { kind: "person", person: as.person } as const;
	let project = "" as WorkspaceId;
	await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const home = { workspace: await things.pi({}, ctx), name: "App", input: { folder }, by };
		({ workspace: project } = await makeWorkspace(things, Project, home, ctx));
		const made = { workspace: project, name: "Issues", input: { repo: "acme/app" }, by };
		({ thing: board } = await makeThing(things, BoardKind, made, ctx));
	}, context);
	const link = boardLink({ workspace: project, board }, "acme/app", "issues", 4);
	const answer = `First [#4](${link}), then [GitHub's](https://github.com/acme/app/issues/4).`;
	await opus.make(server, project, as, answer);
	session = await (await server.client(as, context)).root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: project, thing: board });
		await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
		return ref.openCoordinator!({}, ctx);
	}, context);
});
after(() => page?.close(context));

/** The link in the answer that says `words`. */
const linkOf = (words: string) =>
	`[...document.querySelectorAll("[data-transcript-markdown] a")].find((one) => one.textContent === ${JSON.stringify(words)})`;

/** Shows the coordinator's session at `origin`, signed in there too, and waits for its answer. */
async function answerAt(origin: string): Promise<void> {
	const { browser } = page;
	const kept = await browser.evaluate<[string, string][]>("Object.entries(localStorage)");
	await browser.open(`${origin}/_pi-roam/signed-in`);
	await browser.evaluate(
		`for (const [key, value] of ${JSON.stringify(kept)}) localStorage.setItem(key, value); undefined`,
	);
	await browser.open(`${origin}/at/w/${session}`);
	await browser.wait(`${linkOf("#4")} !== undefined`);
	await browser.evaluate(`${linkOf("#4")}.setAttribute("data-pressed", "")`);
}

it("opens the issue on the board in the same tab, on whatever host name Pi is used", async () => {
	const { browser, origin } = page;
	await browser.open(`${origin}/_pi-roam/signed-in`);
	for (const host of [origin, origin.replace("127.0.0.1", "localhost")]) {
		await answerAt(host);
		const { index } = await browser.history();
		// By mouse, then by finger.
		if (host === origin) await browser.click("[data-pressed]");
		else {
			await browser.settled("[data-pressed]");
			const { x, y, width, height } = await browser.box("[data-pressed]");
			const touchPoints = [{ x: x + width / 2, y: y + height / 2 }];
			await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
			await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		}
		await browser.wait(`document.querySelector('[data-issue-board="4"] [data-board-row="4"]') !== null`);
		assert.equal(await browser.evaluate("location.origin"), host);
		assert.match(await browser.evaluate<string>("location.pathname"), new RegExp(`/t/${board}/-/4$`));
		assert.equal((await browser.history()).index, index + 1, "one step, so Back leads to the answer");
		assert.deepEqual(await browser.others(), [], "no other tab");
		await browser.back();
		await browser.wait(`${linkOf("#4")} !== undefined`);
	}
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(page.server.errors, []);
});

it("leaves every other link as it is", async () => {
	await answerAt(page.origin);
	const [href, target] = await page.browser.evaluate<string[]>(`(() => {
		const link = ${linkOf("GitHub's")};
		link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
		return [link.href, link.target];
	})()`);
	assert.deepEqual([href, target], ["https://github.com/acme/app/issues/4", "_blank"]);
});
