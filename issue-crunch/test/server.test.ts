// The board on the server: it fills itself without anyone holding it, says why a look failed and keeps what it had, and
// only an Editor names the repository.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type EpochMs, until } from "@earendil-works/pi-roam/v1";
import { ids, type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind } from "../contract.ts";
import { issueCrunchServer } from "../facet.ts";
import { type GitHub, GitHubFailed } from "../github.ts";
import { dueAt } from "../looks.ts";
import { issueCrunchPlugin } from "../plugin.ts";
import { BoardStore } from "../store.ts";
import { fakeGitHub, issueNode } from "./fake-github.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof BoardKind>;
let github: GitHub;
let looks: number;
beforeEach(async () => {
	looks = 0;
	github = fakeGitHub({ issues: [issueNode(1)] });
	const server = issueCrunchServer((query, variables, ctx) => {
		if (query.includes("defaultBranchRef")) looks += 1;
		return github(query, variables, ctx);
	});
	k = await kindServer({ name: issueCrunchPlugin.name, root: ROOT, server }, BoardKind, context);
});
afterEach(() => k.close());

async function board(role: "viewer" | "editor") {
	const ann = await k.person("Ann");
	const thing = await k.thingIn(k.pi);
	await k.role(k.pi, thing, { kind: "person", person: ann.person }, role);
	return { ann, thing };
}

it("looks at a repository once it is named, and again when asked", async () => {
	const { ann, thing } = await board("editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		assert.equal(ref.snapshot!.value, null);
		await ref.setRepo!({ repo: "acme/app" }, ctx);
		await until(ref.snapshot!, (now) => now?.issues.length === 1, within("the first look", ctx));
		github = fakeGitHub({ issues: [issueNode(1), issueNode(2)] });
		await ref.refresh!(ctx);
		await until(ref.snapshot!, (now) => now?.issues.length === 2, within("the look asked for", ctx));
		assert.equal(looks, 2, "one look each, none in between");
	});
});

it("looks again when it is asked during a look, which may have read what is older", async () => {
	const { ann, thing } = await board("editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		const older = github;
		let release = () => {};
		const reading = new Promise<void>((resolve) => {
			github = async (...args) => {
				resolve();
				await new Promise<void>((go) => {
					release = go;
				});
				return older(...args);
			};
		});
		await ref.setRepo!({ repo: "acme/app" }, ctx);
		await reading;
		await ref.refresh!(ctx);
		github = fakeGitHub({ issues: [issueNode(1), issueNode(2)] });
		release();
		await until(ref.snapshot!, (now) => now?.issues.length === 2, within("the look asked for meanwhile", ctx));
	});
});

it("takes an ask in the very millisecond a look ended for a new one", async () => {
	const store = await k.host.get(BoardStore, {}, context);
	// Of no repository, so the loop leaves it alone.
	const quiet = ids.thing("quiet", BoardKind);
	const real = Date.now;
	const now = real();
	try {
		Date.now = () => now;
		await store.name({ board: quiet, repo: "" }, context);
		const read = async () => (await store.boards.one.page({ board: quiet }, 1, context)).items[0]!;
		const { asked } = (await read()).freshness;
		await store.looked({ board: quiet, repo: "", asked, since: asked, found: null, problem: "none" }, context);
		assert.notEqual(dueAt({ ...(await read()), repo: "acme/app" }), 0, "answered");
		await store.ask({ board: quiet }, context);
		assert.equal(dueAt({ ...(await read()), repo: "acme/app" }), 0);
	} finally {
		Date.now = real;
	}
});

it("keeps what it had when a look fails, says why, and recovers", async () => {
	const { ann, thing } = await board("editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		await ref.setRepo!({ repo: "acme/app" }, ctx);
		await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
		const working = github;
		github = async () => {
			throw new GitHubFailed("login", "signed out");
		};
		await ref.refresh!(ctx);
		await until(ref.freshness!, ({ problem }) => problem === "login", within("the problem", ctx));
		assert.equal(ref.snapshot!.value?.issues.length, 1);
		github = working;
		await ref.refresh!(ctx);
		await until(ref.freshness!, ({ problem }) => problem === "none", within("the recovery", ctx));
	});
});

it("drops another repository's issues when it is renamed", async () => {
	const { ann, thing } = await board("editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		await ref.setRepo!({ repo: "acme/app" }, ctx);
		await until(ref.snapshot!, (now) => now?.repo === "acme/app", within("the first look", ctx));
		await ref.setRepo!({ repo: "acme/site" }, ctx);
		await until(ref.snapshot!, (now) => now?.repo === "acme/site", within("the other repository", ctx));
	});
});

it("remembers a freeze until someone ends it or names another repository", async () => {
	const { ann, thing } = await board("editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		const frozen = (is: boolean) => until(ref.frozen!, (now) => now === is, within(`frozen: ${is}`, ctx));
		await ref.setRepo!({ repo: "acme/app" }, ctx);
		assert.equal(ref.frozen!.value, false);
		await ref.setFrozen!({ frozen: true }, ctx);
		await frozen(true);
		await ref.setRepo!({ repo: "acme/app" }, ctx);
		await until(ref.snapshot!, (now) => now !== null, within("the look", ctx));
		assert.equal(ref.frozen!.value, true, "the same repository named again");
		await ref.setFrozen!({ frozen: false }, ctx);
		await frozen(false);
		await ref.setFrozen!({ frozen: true }, ctx);
		await frozen(true);
		await ref.setRepo!({ repo: "acme/site" }, ctx);
		await frozen(false);
	});
});

it("lets a Viewer refresh, not name the repository", async () => {
	const { ann, thing } = await board("viewer");
	await k.holding(ann, k.pi, thing, async (ref) => {
		assert.equal(ref.setRepo, undefined);
		assert.notEqual(ref.refresh, undefined);
	});
});

it("waits longer after GitHub's rate limit, whoever asks", () => {
	const at = (ms: number) => ms as EpochMs;
	const row = (problem: "none" | "limited", asked: number) =>
		({ board: "b", repo: "acme/app", freshness: { asked: at(asked), checked: at(1_000), problem } }) as never;
	assert.equal(dueAt(row("none", 500)), 1_000 + 120_000);
	assert.equal(dueAt(row("none", 2_000)), 0);
	assert.equal(dueAt(row("limited", 2_000)), 1_000 + 900_000);
});
