// What a look makes of GitHub's answers: held pull requests, issues closed from side branches, epics whose parent is
// closed, further pages of issues, and what a failed `gh` meant.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { answerIn, applyTo, closedBy, type GitHub, GitHubFailed, isDenied, lookAt, problemOf } from "../github.ts";
import { commitOf, FakeRepository, fakeGitHub, issueNode, pullNode } from "./fake-github.ts";

describe("a look at a repository", () => {
	it("reads an issue's labels, epic and blockers", async () => {
		const parent = {
			number: 9,
			title: "Epic",
			url: "u9",
			state: "CLOSED",
			subIssuesSummary: { total: 3, completed: 2 },
		};
		const {
			snapshot: { issues, epics },
		} = await lookAt(
			"acme/app",
			fakeGitHub({ issues: [issueNode(1, { labels: ["bug"], parent, blockedBy: 2 })] }),
			context,
		);
		assert.deepEqual(issues, [{ number: 1, title: "Issue 1", url: "u1", labels: ["bug"], parent: 9, blockedBy: 2 }]);
		assert.deepEqual(epics, [{ number: 9, title: "Epic", url: "u9", open: false, total: 3, closed: 2 }]);
	});

	it("reads every page of issues", async () => {
		const issues = Array.from({ length: 230 }, (_, at) => issueNode(at + 1));
		const { snapshot: found } = await lookAt("acme/app", fakeGitHub({ issues }), context);
		assert.equal(new Set(found.issues.map(({ number }) => number)).size, 230);
	});

	it("reads each pull request's newest commit and what GitHub says of merging it, in the same request", async () => {
		const asked: string[] = [];
		const pulls = [
			pullNode(1),
			pullNode(2, { mergeState: "BLOCKED" }),
			pullNode(3, { mergeState: "CLEAN", mergeable: "UNKNOWN" }),
			pullNode(4, { mergeState: "A_NEW_ONE" }),
		];
		const github = fakeGitHub({ pulls });
		const spy: GitHub = (query, variables, ctx) => {
			asked.push(query);
			return github(query, variables, ctx);
		};
		const { heads, whole } = await lookAt("acme/app", spy, context);
		assert.deepEqual(
			heads.map(({ pull, head, merge }) => [pull, head, merge]),
			[
				[1, commitOf(1), "clean"],
				[2, commitOf(2), "blocked"],
				[3, commitOf(3), "unknown"],
				[4, commitOf(4), "blocked"],
			],
		);
		assert.deepEqual([whole, asked.length], [true, 2], "one request, and the one for other branches");
		const many = Array.from({ length: 100 }, (_, at) => pullNode(at + 1));
		assert.equal((await lookAt("acme/app", fakeGitHub({ pulls: many }), context)).whole, false, "there may be more");
	});

	it("holds a pull request whose title, branch or label says so", async () => {
		const pulls = [
			pullNode(1, { title: "site: copy (hold until 1.13 ships)" }),
			pullNode(2, { head: "site/1.13-hold" }),
			pullNode(3, { labels: ["no-merge"] }),
			pullNode(4, { title: "fix: placeholder text on the threshold screen" }),
		];
		const { snapshot: found } = await lookAt("acme/app", fakeGitHub({ pulls }), context);
		assert.deepEqual(
			found.pulls.map(({ held }) => held),
			[true, true, true, false],
		);
	});

	it("finds the open issues merged into an epic's branch, and whether that branch reached the default one", async () => {
		const merges = [
			{ number: 20, title: "feat: rows (#1)", body: "", base: "epic-a", at: "2026-01-02" },
			{ number: 21, title: "feat: job", body: "Closes #2", base: "epic-b", at: "2026-01-02" },
			{ number: 22, title: "feat: more", body: "Closes #3", base: "epic-b", at: "2026-01-09" },
			{ number: 23, title: "feat: old", body: "Closes #99", base: "epic-b", at: "2026-01-02" },
		];
		const { snapshot: found } = await lookAt(
			"acme/app",
			fakeGitHub({
				issues: [issueNode(1), issueNode(2), issueNode(3)],
				merges,
				reached: { "epic-b": "2026-01-05" },
			}),
			context,
		);
		assert.deepEqual(
			found.landed.map(({ issue, branch, inDefault }) => [issue, branch, inDefault]),
			[
				[1, "epic-a", false],
				[2, "epic-b", true],
				[3, "epic-b", false], // merged into the branch after the branch was
			],
		);
	});

	it("passes a branch's name as a variable, never in the query", async () => {
		const asked: string[] = [];
		const github = fakeGitHub({
			issues: [issueNode(1)],
			merges: [{ number: 20, title: "x (#1)", body: "", base: 'a") { evil }', at: "2026-01-02" }],
		});
		const spy: GitHub = (query, variables, ctx) => {
			asked.push(query);
			return github(query, variables, ctx);
		};
		await lookAt("acme/app", spy, context);
		assert.ok(asked.every((query) => !query.includes("evil")));
	});
});

it("reads which issues a pull request closes", () => {
	assert.deepEqual(closedBy("feat: rows (#1193)", "Closes #7\n\nfixes: #8, refs #9. Closes #7"), [7, 8, 1193]);
	assert.deepEqual(closedBy("chore: see #5", "Follow-up of #6"), []);
});

it("tells apart why gh failed", () => {
	assert.equal(problemOf("gh: Could not resolve to a Repository with the name 'a/b'."), "missing");
	assert.equal(problemOf("gh: Could not resolve to an Issue with the number of 1."), "missing");
	assert.equal(problemOf("To get started with GitHub CLI, please run:  gh auth login"), "login");
	assert.equal(problemOf("gh: API rate limit exceeded for user ID 1."), "limited");
	assert.equal(problemOf("error connecting to api.github.com"), "failed");
});

it("keeps GitHub's own words apart from gh's", () => {
	assert.equal(answerIn("gh: Pull Request is not mergeable\n"), "Pull Request is not mergeable");
	assert.equal(answerIn("error connecting to api.github.com\ncheck your internet connection"), "");
	assert.equal(answerIn("gh: One\ngh: Two"), "One Two");
});

it("tells a login that may not write from a rate limit", () => {
	assert.equal(isDenied("gh: ann does not have the correct permissions to execute `CloseIssue`"), true);
	assert.equal(isDenied("gh: Resource not accessible by personal access token"), true);
	assert.equal(isDenied("gh: You have exceeded a secondary rate limit"), false);
	assert.equal(isDenied("gh: Could not resolve to an Issue with the number of 9."), false);
});

describe("applying a verdict", () => {
	const at = (number: number) => ({ repo: "acme/app", number });
	const CLOSE = { kind: "close", reason: "COMPLETED" } as const;
	const READY = { kind: "label", label: "ready-for-agent" } as const;
	const written = ({ writes }: FakeRepository) => writes.map(({ name }) => name);

	it("leaves an issue that closed meanwhile alone", async () => {
		const repository = new FakeRepository([{ number: 1 }]);
		repository.issues.get(1)!.open = false;
		await applyTo(at(1), CLOSE, "Done.", repository.github, context);
		await applyTo(at(1), READY, "", repository.github, context);
		assert.deepEqual(repository.writes, []);
	});

	it("posts a comment once, also when the close after it had failed", async () => {
		const repository = new FakeRepository([{ number: 1 }]);
		repository.before = async ({ name }) => {
			if (name === "closeIssue") throw new GitHubFailed("failed", "the network");
		};
		await assert.rejects(applyTo(at(1), CLOSE, "Done.\n\nSee #2.", repository.github, context));
		repository.before = async () => {};
		// As GitHub gives a comment back.
		repository.issues.get(1)!.comments[0]!.body = "Done.\r\n\r\nSee #2.";
		await applyTo(at(1), CLOSE, "Done.\n\nSee #2.", repository.github, context);
		assert.deepEqual(written(repository), ["addComment", "closeIssue"]);
		assert.equal(repository.issues.get(1)!.open, false);
	});

	it("posts its comment though someone else said the same", async () => {
		const repository = new FakeRepository([{ number: 1 }]);
		repository.issues.get(1)!.comments.push({ body: "Done.", viewerDidAuthor: false });
		await applyTo(at(1), CLOSE, "Done.", repository.github, context);
		assert.deepEqual(written(repository), ["addComment", "closeIssue"]);
	});

	it("gives a label it does not have yet, and says when the repository has none such", async () => {
		const repository = new FakeRepository([{ number: 1, labels: ["ready-for-agent", "needs-info"] }]);
		await applyTo(at(1), READY, "", repository.github, context);
		assert.deepEqual(written(repository), ["removeLabelsFromLabelable"]);
		repository.labels = ["needs-info"];
		const failed = (problem: string) => (error: unknown) =>
			error instanceof GitHubFailed && error.problem === problem;
		await assert.rejects(applyTo(at(1), READY, "", repository.github, context), failed("label"));
		await assert.rejects(applyTo(at(9), READY, "", repository.github, context), failed("missing"));
		assert.equal(repository.writes.length, 1, "nothing half done");
	});
});
