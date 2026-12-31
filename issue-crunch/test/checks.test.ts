// What a commit's checks come to, one by one rather than by GitHub's word for them all, as a look at a repository reads them.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { lookAt, pullAt } from "../github.ts";
import { commitOf, FakeRepository, pullNode, suiteNode } from "./fake-github.ts";

type Given = NonNullable<Parameters<typeof pullNode>[1]>;

/** What a look and a second look at one pull request make of its checks: the same. */
async function checksOf(given: Given): Promise<string> {
	const { checks, unclear } = await toldOf(given);
	return unclear ? "unclear" : checks;
}
async function toldOf(given: Given) {
	const repository = new FakeRepository([]);
	repository.pulls = [pullNode(1, given)];
	const { snapshot, heads } = await lookAt("acme/app", repository.github, context);
	const one = await pullAt({ repo: "acme/app", number: 1 }, repository.github, context);
	assert.equal(one?.checks, snapshot.pulls[0]?.checks, "both looks");
	assert.equal(one?.unclear, heads[0]?.unclear, "both looks");
	return one!;
}
const OLD = { run: 1, workflow: 7 };
const NEW = { run: 2, workflow: 7 };

it("counts the newest run of each workflow's check, so one cancelled for a later one is no failure", async () => {
	// As GitHub has it for a pull request whose label started the workflow anew.
	const runs = [
		{ name: "changes", id: 1, conclusion: "SUCCESS", ...OLD },
		{ name: "unit", id: 3, conclusion: "SUCCESS", ...NEW },
		{ name: "unit", id: 2, conclusion: "CANCELLED", ...OLD },
	];
	assert.equal(await checksOf({ runs }), "passed");
	const [, passed, cancelled] = runs;
	const coming = { runs: [cancelled!], suites: [suiteNode("IN_PROGRESS", 2, 7), suiteNode("COMPLETED", 1, 7)] };
	assert.equal(await checksOf({ checks: "FAILURE", ...coming }), "running", "the later run has not come to it yet");
	const other = { runs: [cancelled!], suites: [suiteNode("IN_PROGRESS", 2, 8)] };
	assert.equal(await checksOf({ checks: "FAILURE", ...other }), "failed", "another workflow takes no one's place");
	const twins = [
		{ ...passed!, id: 4 },
		{ ...passed!, conclusion: "FAILURE" },
	];
	assert.equal(await checksOf({ checks: "FAILURE", runs: twins }), "failed", "two jobs of one name in one run");
	assert.equal(await checksOf({ checks: "FAILURE", runs: [cancelled!] }), "failed", "nothing came after it");
	assert.equal(await checksOf({ checks: "FAILURE", runs: [cancelled!, { ...passed!, workflow: 8 }] }), "failed");
	assert.equal(await checksOf({ checks: "FAILURE", runs: [passed!, { ...cancelled!, id: 4 }] }), "failed");
});

it("takes no pull request with more checks than one page for passed", async () => {
	assert.deepEqual(
		[await checksOf({ moreChecks: true }), (await toldOf({ moreChecks: true })).checks],
		["unclear", "running"],
	);
});

it("counts checks for the newest commit alone, and a workflow that is still under way as running", async () => {
	assert.equal(await checksOf({ commit: commitOf(2), checkedAt: commitOf(1) }), "running");
	assert.equal(await checksOf({ commit: commitOf(2), checkedAt: commitOf(1), checks: "FAILURE" }), "running");
	assert.equal(await checksOf({ suites: [suiteNode("IN_PROGRESS", 1)] }), "running", "its next job is yet to come");
	assert.equal(await checksOf({ checks: null, suites: [suiteNode("QUEUED", 1)] }), "running");
	assert.equal(await checksOf({ suites: [suiteNode("QUEUED"), suiteNode("COMPLETED", 1)] }), "passed");
	assert.equal(await checksOf({ checks: null, suites: [suiteNode("QUEUED")] }), "none");
});

it("takes checks for passed only when GitHub's own word, asked for alone, says so too", async () => {
	const one = { name: "unit", id: 1, ...OLD };
	const passed = [{ ...one, conclusion: "SUCCESS" }];
	for (const [checks, told] of [
		["SUCCESS", "passed"],
		["FAILURE", "unclear"],
		["ERROR", "unclear"],
		["PENDING", "unclear"],
		["EXPECTED", "unclear"],
		["A_NEW_ONE", "unclear"],
		[null, "unclear"],
	] as const)
		assert.equal(await checksOf({ checks, runs: passed }), told, String(checks));
	assert.equal(await checksOf({ checks: "SUCCESS", runs: [{ ...one, conclusion: "FAILURE" }] }), "unclear");
	assert.equal(await checksOf({ checks: "SUCCESS", runs: [] }), "unclear");
	assert.equal(await checksOf({ checks: "PENDING", runs: [{ ...one, conclusion: "FAILURE" }] }), "running");
	// A check that failed, and that a later run skips.
	const skipped = [
		{ ...one, conclusion: "FAILURE" },
		{ name: "unit", id: 2, conclusion: "SKIPPED", ...NEW },
	];
	assert.equal(await checksOf({ checks: "FAILURE", runs: skipped }), "unclear");
});

it("counts a workflow run that failed without a check for it as failed, unless a later run took its place", async () => {
	const failed = (run: number, workflow = 8, how = "FAILURE") => suiteNode("COMPLETED", run, workflow, how);
	for (const how of ["FAILURE", "STARTUP_FAILURE", "TIMED_OUT", "CANCELLED"])
		assert.equal(await checksOf({ suites: [suiteNode("COMPLETED", 1), failed(2, 8, how)] }), "failed", how);
	assert.equal(await checksOf({ checks: null, suites: [failed(2)] }), "failed");
	assert.equal(await checksOf({ suites: [failed(2), suiteNode("COMPLETED", 3, 8)] }), "passed");
	assert.equal(await checksOf({ suites: [suiteNode("COMPLETED", 2, 8), failed(3)] }), "failed");
	assert.equal(await checksOf({ suites: [suiteNode("COMPLETED", 2, 8, "SKIPPED")] }), "passed");
});
