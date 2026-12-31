// A coding agent on a real Pi, its model answering from a script: the worktree made on This device by the real git, the
// session located in it, a question answered in the same session, and the pull request reported through the agents' tool;
// then a review of it in a session of its own, reported through theirs, a person's merge through the stand-in for `gh`, and what
// was left thrown away.
// And the machine rule as Pi has it: what a role at the project lets a person do on its machine.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	agentTool,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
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
import { REPORT_TOOL } from "../coding-brief.ts";
import { type BoardId, BoardKind, type CodeReport, type Run, type Workplace } from "../contract.ts";
import { piDesk } from "../desk.ts";
import { piMachines } from "../machine.ts";
import { REVIEW_TOOL } from "../review-brief.ts";
import { type Clone, clone } from "./clone.ts";
import { fakeGh } from "./fake-gh.node.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

type Board = Reference<typeof BoardKind.contract>;

let log: string;
let on: Clone;
let t: TestServer;
let owner: PagePerson;
let project: WorkspaceId;
let board: BoardId;
let machine: MachineId;

before(async () => {
	log = await fakeGh();
});
beforeEach(async () => {
	on = clone();
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	const by = { kind: "person", person: owner.person } as const;
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const home = { workspace: await things.pi({}, ctx), name: "App", input: { folder: ids.folder(on.folder) }, by };
		({ workspace: project } = await makeWorkspace(things, Project, home, ctx));
		({ thing: board } = await makeThing(
			things,
			BoardKind,
			{ workspace: project, name: "Issues", input: { repo: "acme/app" }, by },
			ctx,
		));
		machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
	}, context);
});
afterEach(async () => {
	await t?.close(context);
	on.remove();
});

/** Runs `fn` with the board held as `who`, once GitHub was read. */
async function as<T>(who: PagePerson, fn: (ref: Board, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: project, thing: board });
		await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
		return fn(ref, ctx);
	}, context);
}

const place = (more: Partial<Workplace> = {}): Workplace => ({
	machine,
	repository: on.repository,
	worktrees: on.worktrees,
	atOnce: 1,
	setup: 'pwd > "$CRUNCH_WORKTREE/made"',
	checks: "",
	notes: "",
	model: null,
	...more,
});

async function stage(ref: Board, issue: number, is: Run["stage"], ctx: Ctx<PiRoamPrincipal>): Promise<Run> {
	const its = (all: readonly Run[]) => all.find((one) => one.issue === issue);
	return its(await until(ref.runs!, (all) => its(all)?.stage === is, within(`#${issue} ${is}`, ctx)))!;
}

/** A script calling the agents' tool with a report on issue 4. */
const reporting = (said: CodeReport) =>
	callAnswer("codemode", {
		code: `return await tools.${REPORT_TOOL}(${JSON.stringify({ board, issue: 4, ...said })});`,
	});

/** A script asking a person about what the agents' `read` says of the queue. */
const askingWhatItReads = () =>
	callAnswer("codemode", {
		code: `const { rows, pausedBy } = await tools.${agentTool(BoardKind.name, "read")}({ board: "${board}", lists: ["working", "next"] });
const seen = rows.map((one) => one.rows.map(({ number, stage, run }) => [number, stage, run?.branch, run?.base]));
return await tools.${REPORT_TOOL}({ board: "${board}", issue: 4, outcome: "decision", question: JSON.stringify([pausedBy, seen]), options: ["A", "B"], pick: "A" });`,
	});

/** A script of a reviewer: says what tools it has, and reports on pull request 11 at `head`. */
const reviewing = (head: string) =>
	callAnswer("codemode", {
		code: `const has = [];
for (const name of ["read", "bash", "write", "edit"]) {
	// One that is off can't even be named.
	try { if (typeof tools[name] === "function") has.push(name); } catch {}
}
return await tools.${REVIEW_TOOL}({ board: "${board}", pull: 11, head: "${head}", findings: [{ kind: "remark", wrong: "It is short.", shown: "Read it" }], checked: has.join(), byHand: "" });`,
	});

it("builds an issue in a worktree of its own: asks, is answered, reports its pull request, has it reviewed and merged", async () => {
	on.commitTo("crunch/4-issue-4", "work.txt");
	const head = on.pull(11, "crunch/4-issue-4");
	on.git(["push", "-q", "origin", "--delete", "crunch/4-issue-4"]);
	const script = [
		askingWhatItReads(),
		"Asked.",
		reporting({ outcome: "pr", pull: 11, checked: "npm test passed", toCheck: "Nothing" }),
		"Done.",
	];
	const provider = await testModelProvider(t, { workspace: project, by: owner, script }, context);
	// Each session starts a provider's script anew.
	const reviewer = { name: "Reviewer", script: [reviewing(head), "Reviewed."] };
	const reviews = await testModelProvider(t, { workspace: project, by: owner, ...reviewer }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const worktree = join(on.worktrees, "4");
	await as(owner, async (ref, ctx) => {
		await ref.setWorkplace!(place({ model }), ctx);
		await ref.queueIssue!({ issue: 4 }, ctx);
		await ref.queueIssue!({ issue: 5 }, ctx);
		const asked = await stage(ref, 4, "waiting", ctx);
		await ref.removeFromQueue!({ issue: 5 }, ctx);
		await ref.stopRun!({ issue: 5 }, ctx);
		const itself = [4, "working", asked.branch, "main"];
		assert.deepEqual(JSON.parse(asked.report!.question!), [0, [[itself], [[5, "queued", "", ""]]]]);
		assert.equal(readFileSync(join(worktree, "made"), "utf8"), `${worktree}\n`);
		assert.equal(on.git(["symbolic-ref", "--short", "HEAD"], worktree), asked.branch);
		await t.host.root(async (server) => {
			const { info } = await server.get(Workspace, { workspace: asked.session });
			assert.deepEqual([info.value.parent, info.value.name], [project, "Build #4"]);
		}, context);
		writeFileSync(`${log}.pulls`, `${asked.branch}\n${head}`);
		await ref.answerRun!({ issue: 4, answer: "B", since: asked.since }, ctx);
		const opened = await stage(ref, 4, "pr", ctx);
		assert.deepEqual([opened.session, opened.report?.pull], [asked.session, 11]);
		await until(ref.snapshot!, (now) => now?.pulls.some(({ number }) => number === 11) === true, within("it", ctx));

		// Neither Opus nor Sonnet is offered here, and nothing else reviews before a person says so.
		const review = async (stage: string) => {
			const all = await until(ref.reviews!, ([one]) => one?.stage === stage, within(`a review ${stage}`, ctx));
			return all[0]!;
		};
		assert.equal((await review("failed")).trouble?.step, "model");
		await ref.setReviewModel!({ look: "review", model: { ...model, provider: reviews } }, ctx);
		await ref.reviewPull!({ pull: 11 }, ctx);
		const { report, session } = await review("reviewed");
		assert.deepEqual([report?.head, report?.base, report?.findings.length], [head, "main", 1]);
		assert.equal(report?.checked, "read,bash", "no tool that writes files");
		assert.notEqual(session, asked.session);
		await t.host.root(async (server) => {
			const { info } = await server.get(Workspace, { workspace: session });
			assert.deepEqual([info.value.parent, info.value.name], [project, "Review #11"]);
		}, context);

		const read = { session, head, base: "main" };
		await ref.mergePull!({ pull: 11, head, base: "main", against: [], skipped: [], review: read }, ctx);
		await until(ref.snapshot!, (now) => now?.pulls.every(({ number }) => number !== 11) === true, within("it", ctx));
		const calls = readFileSync(log, "utf8").trimEnd().split("\n");
		const sent = calls
			.map((line) => JSON.parse(line) as string[])
			.filter((args) => args.join().includes("mergePull"));
		assert.equal(sent.length, 1);
		assert.deepEqual(sent[0]!.slice(4), ["-f", "pull=pull:11", "-f", `head=${head}`]);

		// It was merged a moment ago, so the board leaves it. A person need not wait: they see what the setup left, and press.
		const [left] = await until(ref.remains!, ([one]) => one?.pull === 11, within("what is left", ctx));
		assert.deepEqual([left?.issue, left?.worktree, left?.why[0]?.kind], [4, worktree, "soon"]);
		const { lost, bars, commit, print, at } = await ref.lookAtRemains!({ issue: 4, orphan: "" }, ctx);
		assert.deepEqual([lost.map(({ kind, names }) => [kind, names]), bars], [[["changed", ["made"]]], []]);
		await ref.throwAway!({ issue: 4, orphan: "", commit, print, at }, ctx);
		await until(ref.runs!, ({ length }) => length === 0, within("its end", ctx));
		assert.deepEqual([existsSync(worktree), on.git(["branch", "--list", asked.branch])], [false, ""]);
		await t.host.root(async (server) => {
			const things = await server.get(Things, {});
			const archived = await things.archivedOf({ workspaces: [asked.session, session] }, server);
			assert.deepEqual(
				archived.map((one) => one.archived),
				[true, true],
			);
		}, context);
	});
	assert.deepEqual(t.errors, []);
});

it("lets a person use the project's machine for agents only while a role there gives them Use", async () => {
	const leo = await person(t, { name: "Leo" }, context);
	const role = (workspace: WorkspaceId, thing: BoardId | undefined, rung: "viewer" | "editor") =>
		t.host.root(async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			const party = { kind: "person", person: leo.person } as const;
			await share.setRole({ party, role: rung, ...(thing === undefined ? {} : { thing }) }, ctx);
		}, context);
	await role(project, undefined, "viewer");
	await role(project, board, "editor");
	const provider = await testModelProvider(t, { workspace: project, by: owner, script: ["Hm."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	await as(owner, async (ref, ctx) => void (await ref.setWorkplace!(place({ model, setup: "sleep 2" }), ctx)));
	await as(leo, async (ref, ctx) => {
		await refused(ref.setWorkplace!(place(), ctx), "forbidden", "codeNeedsMachine");
		await refused(ref.queueIssue!({ issue: 5 }, ctx), "forbidden", "codeNeedsMachine");
	});
	const machines = piMachines({ registry: () => ({ value: { host: t.host } }) } as never);
	const has = (one: MachineId) => machines.has({ project, machine: one }, context);
	assert.deepEqual([await has(machine), await has("nowhere" as MachineId)], [true, false], "whoever may use it");
	await role(project, undefined, "editor");
	await as(leo, async (ref, ctx) => void (await ref.queueIssue!({ issue: 5 }, ctx)));
	// Taken back before the worktree is ready: its session is not made.
	await role(project, undefined, "viewer");
	await as(owner, async (ref, ctx) => {
		const failed = await stage(ref, 5, "failed", ctx);
		assert.equal(failed.trouble?.step, "queuer");
		assert.equal(failed.session, "");
		await refused(
			ref.setWorkplace!(place({ machine: "nowhere" as MachineId }), ctx),
			"forbidden",
			"codeNeedsMachine",
		);
	});
	assert.equal(existsSync(join(on.worktrees, "5", "made")), false);
});

it("lets a person merge while they are an Editor of the board, asked anew each time", async () => {
	const desk = piDesk({ registry: () => ({ value: { host: t.host } }) } as never);
	const leo = await person(t, { name: "Leo" }, context);
	const may = () => desk.mayMerge(leo.person, board, context);
	assert.deepEqual([await desk.mayMerge(owner.person, board, context), await may()], [true, false]);
	for (const [rung, merges] of [
		["editor", true],
		["participant", false],
	] as const) {
		await t.host.root(async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace: project }), "share")!;
			await share.setRole({ party: { kind: "person", person: leo.person }, role: rung, thing: board }, ctx);
		}, context);
		assert.equal(await may(), merges, rung);
	}
});

it("makes one session for one start, however often it is asked, and another for the next", async () => {
	// The desk needs no more of an object than the host it runs on.
	const desk = piDesk({ registry: () => ({ value: { host: t.host } }) } as never);
	const at = { machine, folder: on.repository };
	const asked = { project, person: owner.person, name: "Build #4 (t1)", model: null, at, once: true } as const;
	const first = await desk.open(asked, context);
	assert.equal(await desk.open(asked, context), first);
	await desk.rename(first, "Build #4", context);
	assert.notEqual(await desk.open({ ...asked, name: "Build #4 (t2)" }, context), first);
	assert.deepEqual([await desk.busy(first, context), await desk.atWork(first, context)], [false, false]);
	await desk.archive(first, context);
	assert.equal(await desk.atWork(first, context), false, "nor once it is archived");
	assert.equal(await desk.nameOf(board, context), "Issues");
});
