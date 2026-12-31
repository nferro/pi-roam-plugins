// Triage on a real Pi with real sessions, their agents answering from a script: the project found from a board in a
// session, the brief read and answered through the agents' tool, `write` and `edit` off, the finished sessions archived and
// brought back to be read, and what reaches the `gh` program, argument by argument. GitHub is `gh.ts`, never the real one.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	agentTool,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	refused,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { type BoardId, BoardKind, type Triaged } from "../contract.ts";
import { VERDICT_TOOL } from "../triage-brief.ts";
import { commentOf } from "../verdicts.ts";
import { fakeGh } from "./fake-gh.node.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

type Board = Reference<typeof BoardKind.contract>;

let folder: string;
let log: string;
let t: TestServer;
let owner: PagePerson;
let project: WorkspaceId;
let beside: WorkspaceId;
let board: BoardId;

before(async () => {
	folder = await mkdtemp(join(tmpdir(), "issue-crunch-"));
	log = await fakeGh();
});
after(async () => {
	await rm(folder, { recursive: true, force: true });
});

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	const by = { kind: "person", person: owner.person } as const;
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const home = { workspace: pi, name: "Home", input: { folder: ids.folder(folder) }, by };
		({ workspace: project } = await makeWorkspace(things, Project, home, ctx));
		const errands = { workspace: project, name: "Errands", input: {}, by };
		({ workspace: beside } = await makeWorkspace(things, SessionWorkspace, errands, ctx));
		const issues = { workspace: beside, name: "Issues", input: { repo: "acme/app" }, by };
		({ thing: board } = await makeThing(things, BoardKind, issues, ctx));
	}, context);
});
afterEach(() => t?.close(context));

/** Runs `fn` with the board held in its session as `who`, once GitHub was read. */
async function as<T>(who: PagePerson, fn: (ref: Board, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: beside, thing: board });
		await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
		return fn(ref, ctx);
	}, context);
}

/** A script calling the agents' tool with a verdict on `issue`. */
function reporting(issue: number, verdict: string, evidence: string): string {
	const args = JSON.stringify({ board, issue, verdict, confidence: "high", evidence });
	return callAnswer("codemode", { code: `return await tools.${VERDICT_TOOL}(${args});` });
}

it("judges, looks twice, and closes on GitHub what a person approved", async () => {
	const script = [
		reporting(1, "done", 'Fixed in "abc123"; see `src/a.ts:1`.'),
		"Judged.",
		reporting(1, "done", "abc123 is in main."),
		"Checked.",
	];
	const provider = await testModelProvider(t, { workspace: project, by: owner, script }, context);
	const model = (name: string) => ({ provider, model: ids.model(name), thinking: "off" }) as const;
	await as(owner, async (ref, ctx) => {
		await ref.setTriageModel!({ look: "first", model: model("faux-1") }, ctx);
		await ref.setTriageModel!({ look: "second", model: model("faux-thinking") }, ctx);
		assert.equal(await ref.startTriage!({ issues: [1] }, ctx), 1);
		const judged = await until(
			ref.triaged!,
			([one]) => one?.stage === "judged" && one.second !== null,
			within("both looks", ctx),
		);
		const { first, second } = judged[0] as Triaged;
		assert.deepEqual([first?.verdict, second?.verdict], ["done", "done"]);
		const sessions = [first!.session, second!.session];
		await until(ref.freshness!, () => true, ctx);
		await archived(sessions);

		// One comes back to be read, as it was: in the project, for who asked, without `write` and `edit`.
		await ref.showSession!({ session: sessions[0]! }, ctx);
		await t.host.root(async (server) => {
			const { info } = await server.get(Workspace, { workspace: sessions[0]! });
			assert.deepEqual([info.value.parent, info.value.name], [project, "Triage #1"]);
			const listed = await server.get(ThingsList, {
				workspace: sessions[0]!,
				kind: CodingToolsKind.name,
				from: "",
			});
			const { rows } = await until(listed.list, ({ rows }) => rows.length > 1, within("its tools", server));
			const { thing } = rows.at(-1)!;
			const tools = await server.get(CodingToolsKind.contract, { workspace: sessions[0]!, thing });
			assert.deepEqual([...withTicks(tools, "read")!.disabled.value].sort(), ["edit", "write"]);
		}, context);

		const comment = commentOf(first!, "main");
		await ref.applyVerdict!({ issue: 1, look: "first", verdict: "done", comment }, ctx);
		await until(
			ref.snapshot!,
			(now) => now?.issues.every(({ number }) => number !== 1) === true,
			within("the close", ctx),
		);
		const calls = (await readFile(log, "utf8"))
			.trimEnd()
			.split("\n")
			.map((line) => JSON.parse(line) as string[]);
		// Past `api graphql -f query=…`: each value an argument of its own, whatever is in it.
		assert.deepEqual(
			calls.map((call) => call.slice(4)),
			[
				["-f", "issue=issue:1", "-f", `body=${comment}`],
				["-f", "issue=issue:1", "-f", "reason=COMPLETED"],
			],
		);
	});
	assert.deepEqual(t.errors, []);
});

it("tells an agent that reads the board of a freeze, and shows it the page's stages", async () => {
	const by = { kind: "person", person: owner.person } as const;
	const { thing: near } = await t.host.root(async (ctx) => {
		const issues = { workspace: project, name: "Near", input: { repo: "acme/app" }, by };
		return makeThing(await ctx.get(Things, {}), BoardKind, issues, ctx);
	}, context);
	// What the tool answered comes back as the evidence of a verdict.
	const code = `const { frozen, defaultBranch, rows } = await tools.${agentTool(BoardKind.name, "read")}({ board: "${near}", lists: ["held"] });
const evidence = JSON.stringify([frozen, defaultBranch, rows[0].rows.map((row) => [row.number, row.stage])]);
return await tools.${VERDICT_TOOL}({ board: "${near}", issue: 2, verdict: "ready", confidence: "high", evidence });`;
	const script = [callAnswer("codemode", { code }), "Judged."];
	const provider = await testModelProvider(t, { workspace: project, by: owner, script }, context);
	await (await t.client(owner, context)).root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: project, thing: near });
		await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		await ref.setTriageModel!({ look: "first", model }, ctx);
		await ref.setFrozen!({ frozen: true }, ctx);
		await ref.startTriage!({ issues: [2] }, ctx);
		const [one] = await until(ref.triaged!, ([now]) => now?.stage === "judged", within("the verdict", ctx));
		assert.deepEqual(JSON.parse(one!.first!.evidence), [true, "main", [[10, "frozen"]]]);
		await archived([one!.first!.session]);
	}, context);
});

it("goes on after the server restarted in the middle of a session", async () => {
	const script = [reporting(2, "ready", "All settled."), "Judged."];
	const provider = await testModelProvider(t, { workspace: project, by: owner, script }, context);
	await as(owner, async (ref, ctx) => {
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		await ref.setTriageModel!({ look: "first", model }, ctx);
		await ref.startTriage!({ issues: [2] }, ctx);
		await until(ref.triaged!, ([one]) => one?.stage === "judging", within("its start", ctx));
	});
	t = await t.restart(context);
	await as(owner, async (ref, ctx) => {
		const [one] = await until(ref.triaged!, ([now]) => now?.stage === "judged", within("the verdict", ctx));
		await archived([one!.first!.session]);
	});
});

it("starts nothing for an Editor of the board who is none of the project", async () => {
	const leo = await person(t, { name: "Leo" }, context);
	await t.host.root(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: beside }), "share")!;
		await share.setRole({ party: { kind: "person", person: leo.person }, role: "editor", thing: board }, ctx);
	}, context);
	await as(leo, async (ref, ctx) => {
		await refused(ref.checkTriage!({}, ctx), "forbidden", "needsEditor");
		await refused(ref.startTriage!({ issues: [1] }, ctx), "forbidden", "needsEditor");
	});
	await as(owner, async (ref, ctx) => void (await ref.checkTriage!({}, ctx)));
});

/** Waits until every one of `sessions` is archived: kept, and out of the way. */
async function archived(sessions: readonly SessionId[]): Promise<void> {
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const waiting = within("the archive", ctx);
		for (;;) {
			const now = await things.archivedOf({ workspaces: [...sessions] }, waiting);
			assert.equal(now.length, sessions.length, "none is removed");
			if (now.every((one) => one.archived)) return;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}, context);
}
