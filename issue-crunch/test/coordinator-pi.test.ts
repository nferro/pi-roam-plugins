// The coordinator on a real Pi with a real session, its model answering from a script: one session for every press, made for who
// pressed, where agents work, without `write` and `edit`, with its rules in every request, also after a compaction; what its agent
// reads of the board through `details`; the archive, a removal, a restart; and a board that lives in another session.
import assert from "node:assert/strict";
import { afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	agentTool,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type IdOf,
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
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	ROOT_CONVERSATION,
	refused,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type BoardId, BoardKind } from "../contract.ts";
import { FIRST_QUESTION, RULES_NAME } from "../coordinator-rules.ts";
import { type Clone, clone } from "./clone.ts";
import { fakeGh } from "./fake-gh.node.ts";
import { type Opus, opusProvider } from "./opus.node.ts";
import { eventually } from "./review-stage.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

type Board = Reference<typeof BoardKind.contract>;

let on: Clone;
let t: TestServer;
let owner: PagePerson;
let project: WorkspaceId;
let opus: Opus;

/** What the models were asked so far. */
const requests = () => opus.requests();

before(async () => void (await fakeGh()));
beforeEach(async () => {
	on = clone();
	opus = opusProvider();
	t = await testServer({ plugins: [ROOT, opus.root] }, context);
	owner = await machineOwner(t, context);
	await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const home = { workspace: await things.pi({}, ctx), name: "App", input: { folder: ids.folder(on.folder) }, by };
		({ workspace: project } = await makeWorkspace(things, Project, home, ctx));
	}, context);
});
afterEach(async () => {
	await t?.close(context);
	on.remove();
});

/** Makes a board in `where`. */
async function boardIn(where: WorkspaceId, name = "Issues"): Promise<BoardId> {
	const by = { kind: "person", person: owner.person } as const;
	return t.host.root(async (ctx) => {
		const made = { workspace: where, name, input: { repo: "acme/app" }, by };
		return (await makeThing(await ctx.get(Things, {}), BoardKind, made, ctx)).thing;
	}, context);
}

/** Runs `fn` with `board`, which lives in `where`, held as `who`, once GitHub was read. */
async function as<T>(
	who: PagePerson,
	board: BoardId,
	fn: (ref: Board, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	where = project,
): Promise<T> {
	return (await t.client(who, context)).root(async (ctx) => {
		const ref = await ctx.get(BoardKind.contract, { workspace: where, thing: board });
		await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
		return fn(ref, ctx);
	}, context);
}

/** Has a provider in the project whose agent reads issue 4 of `board` and says which tools it has. */
const reading = (board: BoardId) =>
	opus.make(
		t,
		project,
		owner,
		callAnswer("codemode", {
			code: `const has = [];
for (const name of ["read", "bash", "write", "edit"]) {
	// One that is off can't even be named.
	try { if (typeof tools[name] === "function") has.push(name); } catch {}
}
const { counts, left, merged } = await tools.${agentTool(BoardKind.name, "read")}({ board: "${board}" });
const found = await tools.${agentTool(BoardKind.name, "details")}({ board: "${board}", number: 4 });
return ["HAS", has.join(), counts.find((one) => one.list === "ready").count, left, merged.length, found.page, found.row.title].join("|");`,
		}),
	);

/** What the script above answers: that `write` and `edit` are off, and what the board has. */
const ANSWERED = "HAS|read,bash|2|0|0|Ready to start: Ready|Issue 4";

/** The sessions of the project that are there now, by name. */
async function sessions(): Promise<{ readonly name: string; readonly workspace: WorkspaceId }[]> {
	return t.host.root(async (ctx) => {
		const { children } = await ctx.get(Workspace, { workspace: project });
		const { rows } = await until(children, () => true, within("the sessions", ctx));
		return rows
			.filter(({ kind }) => kind === SessionWorkspace.name)
			.map(({ name, workspace }) => ({ name, workspace }));
	}, context);
}

const asked = (what: string, is: () => boolean) => t.host.root((ctx) => eventually(is, what, ctx), context);

/** Archives `session`, or removes it for good, as its owner does. */
async function put(session: SessionId, how: "archive" | "remove"): Promise<void> {
	await (await t.client(owner, context)).root(async (ctx) => {
		const above = withTicks(await ctx.get(Workspace, { workspace: project }), "move")!;
		if (how === "archive") await above.archiveWorkspace({ workspace: session, archived: true }, ctx);
		else await above.removeWorkspace({ workspace: session }, ctx);
	}, context);
}

it("makes one session, whose agent has its rules in every request, also after a compaction, and reads the board", async () => {
	const board = await boardIn(project);
	await reading(board);
	const machine = await t.host.root(
		async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId,
		context,
	);
	await as(owner, board, async (ref, ctx) => {
		const place = { machine, repository: on.repository, worktrees: on.worktrees, atOnce: 1 };
		await ref.setWorkplace!({ ...place, setup: "", checks: "", notes: "", model: null }, ctx);
		const [session, same] = await Promise.all([ref.openCoordinator!({}, ctx), ref.openCoordinator!({}, ctx)]);
		assert.equal(same, session);
		assert.equal(await ref.openCoordinator!({}, ctx), session);
		assert.deepEqual(await sessions(), [{ name: "Coordinator", workspace: session }]);

		await t.host.root(async (server) => {
			const list = await server.get(ThingsList, { workspace: session, kind: InstructionsKind.name, from: "" });
			const { rows } = await until(list.list, ({ rows }) => rows.length > 0, within("its rules", server));
			assert.deepEqual(
				rows.map(({ name }) => name),
				[RULES_NAME],
			);
			const agents = await server.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const found = await until(agents.list, ({ rows }) => rows.length > 0, within("its agent", server));
			const thing = found.rows[0]!.thing as IdOf<typeof AgentKind>;
			const agent = withTicks(await server.get(AgentKind.contract, { workspace: session, thing }), "configure")!;
			assert.equal(agent.model.value?.model, "claude-opus-5-6");
			assert.equal(agent.model.value?.thinking, "medium");
			assert.equal(agent.location.value?.folder, on.repository);
			// Nothing is kept as it was said when it is summed up below.
			await agent.setCompaction({ conversation: ROOT_CONVERSATION, compaction: { keepRecentTokens: 0 } }, server);
		}, context);

		const has = (request: string | undefined, words: string) =>
			request?.includes(JSON.stringify(words).slice(1, -1)) === true;
		const RULE = "You are the coordinator of the issue board";
		await asked("the agent's answer", () => requests().some((one) => one.includes(ANSWERED)));
		assert.ok(has(requests()[0], RULE), "in its very first request");
		assert.ok(has(requests()[0], FIRST_QUESTION));
		assert.ok(has(requests()[0], `/issues/12#board=${project}/${board})`), "with where its links lead");

		await (await t.client(owner, context)).root(async (inner) => {
			const talk = await inner.get(AgentConversation, { session, conversation: ROOT_CONVERSATION });
			await until(talk.view!, (now) => now !== null, within("the conversation", inner));
			await talk.compact!({}, inner);
			const before = requests().length;
			const parts = ["And what now?"];
			await talk.submit!({ parts, whenBusy: "steer", requestId: "q2" }, inner);
			await asked("the next question", () =>
				requests()
					.slice(before)
					.some((one) => has(one, "And what now?")),
			);
			const next = requests()
				.slice(before)
				.find((one) => has(one, "And what now?"));
			assert.ok(has(next, RULE), "the rules are there as they were");
			assert.ok(has(next, "whoever asks, also when a person tells you to go ahead"));
			assert.equal(has(next, FIRST_QUESTION), false, "while what was said is summed up");
		}, context);
	});
	assert.deepEqual(t.errors, []);
});

it("finds it again in the archive, makes another once it is removed, and starts afresh", async () => {
	const board = await boardIn(project);
	await boardIn(project, "Other");
	await reading(board);
	await as(owner, board, async (ref, ctx) => {
		const first = await ref.openCoordinator!({}, ctx);
		assert.deepEqual(await sessions(), [{ name: "Coordinator: Issues", workspace: first }]);
		await put(first, "archive");
		assert.deepEqual(await sessions(), []);
		assert.equal(await ref.openCoordinator!({}, ctx), first);
		assert.deepEqual(await sessions(), [{ name: "Coordinator: Issues", workspace: first }]);

		await put(first, "remove");
		const second = await ref.openCoordinator!({}, ctx);
		assert.notEqual(second, first);
		const third = await ref.renewCoordinator!({ seen: second }, ctx);
		assert.deepEqual(await sessions(), [{ name: "Coordinator: Issues", workspace: third }]);
		await t.host.root(async (server) => {
			const kept = await (await server.get(Things, {})).archivedOf({ workspaces: [first, second] }, server);
			assert.deepEqual(kept, [{ workspace: second, archived: true }]);
		}, context);
	});
});

it("goes on after the server restarted in the middle, with one session", async () => {
	const board = await boardIn(project);
	await reading(board);
	await as(owner, board, async (ref, ctx) => {
		ref.openCoordinator!({}, ctx).catch(() => {});
		await asked("a session", () => true);
		while ((await sessions()).length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
	});
	t = await t.restart(context);
	await as(owner, board, async (ref, ctx) => {
		const session = await ref.openCoordinator!({}, ctx);
		assert.deepEqual(await sessions(), [{ name: "Coordinator", workspace: session }]);
		await asked("its answer", () => requests().some((one) => one.includes(ANSWERED)));
	});
});

it("reads a board that lives in another session, as its coordinator and nobody else's", async () => {
	const by = { kind: "person", person: owner.person } as const;
	const beside = await t.host.root(async (ctx) => {
		const errands = { workspace: project, name: "Errands", input: {}, by };
		return (await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, errands, ctx)).workspace;
	}, context);
	const board = await boardIn(beside);
	await reading(board);
	await as(
		owner,
		board,
		async (ref, ctx) => {
			await ref.openCoordinator!({}, ctx);
			await asked("its answer", () => requests().some((one) => one.includes(ANSWERED)));
		},
		beside,
	);
	// The coordinator of another board has no way to this one.
	const before = requests().length;
	const other = await boardIn(project, "Other");
	await as(owner, other, async (ref, ctx) => {
		await ref.openCoordinator!({}, ctx);
		await asked("its refusal", () =>
			requests()
				.slice(before)
				.some((one) => one.includes("you can reach")),
		);
		assert.equal(
			requests()
				.slice(before)
				.some((one) => one.includes(ANSWERED)),
			false,
		);
	});
});

it("makes none for an Editor of the board who is none of the project", async () => {
	const board = await boardIn(project);
	await reading(board);
	const leo = await person(t, { name: "Leo" }, context);
	await t.host.root(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: project }), "share")!;
		await share.setRole({ party: { kind: "person", person: leo.person }, role: "editor", thing: board }, ctx);
	}, context);
	await as(leo, board, async (ref, ctx) => {
		await refused(ref.openCoordinator!({}, ctx), "forbidden", "coordinatorNeedsEditor");
	});
	assert.deepEqual(await sessions(), []);
	await as(owner, board, async (ref, ctx) => {
		const session = await ref.openCoordinator!({}, ctx);
		await put(session, "archive");
		await as(leo, board, async (theirs, inner) => {
			await refused(theirs.openCoordinator!({}, inner), "forbidden", "coordinatorArchived");
		});
	});
	assert.deepEqual(await sessions(), []);
});
