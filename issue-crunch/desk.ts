// What triage, coding, reviews, merges, clean-ups and the coordinator ask of Pi, as its server: the project a board lives in, who
// may do what there, the models offered, and sessions made, told, followed, stopped, archived and brought back. A seam of its own, so the loops' tests need
// no agents (`test/fake-desk.ts`).
import {
	ArchivedPlace,
	type Context,
	type Ctx,
	callerKeyOf,
	isChordError,
	type KindName,
	type PersonId,
	type PiRoamPrincipal,
	type Self,
	type SessionId,
	sessionOf,
	ThingPlace,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionControl, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type CodingSwitch, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { type BoardId, BoardKind } from "./contract.ts";
import type { Offers } from "./models.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import type { Standing } from "./steps.ts";

/**
 * A session to make: in `project`, for `person`, on `model` (`null`: whatever the project gives it). `at`: where it works;
 * left out, where the project's own do. `once`: the same name makes one session, however often it is asked for, as after a
 * restart in the middle: until `rename` the session is called by it.
 */
export type NewSession = {
	readonly project: WorkspaceId;
	readonly person: PersonId;
	readonly name: string;
	readonly model: ModelChoice | null;
	readonly at?: { readonly machine: MachineId; readonly folder: string };
	readonly once?: true;
};

/** Where a session is: `gone` when a person removed it for good. */
export type Whereabouts = "there" | "archived" | "gone";

export type Desk = {
	/** The project `board` lives in, or the nearest one above the session it lives in; `null`: none. */
	projectOf(board: BoardId, context: Context): Promise<WorkspaceId | null>;
	/** The place `board` lives in. */
	homeOf(board: BoardId, context: Context): Promise<WorkspaceId>;
	/** What `board` is called (`""`: it is gone). */
	nameOf(board: BoardId, context: Context): Promise<string>;
	/** Whether `project` has no other board than `board`, as far as its own sessions see. */
	isOnlyBoard(board: BoardId, project: WorkspaceId, context: Context): Promise<boolean>;
	/** Whether `person` may start sessions in `project`: an Editor there. */
	mayStart(person: PersonId, project: WorkspaceId, context: Context): Promise<boolean>;
	/** Whether `person` may merge on `board`, by the roles as they are now. */
	mayMerge(person: PersonId, board: BoardId, context: Context): Promise<boolean>;
	offers(project: WorkspaceId, context: Context): Promise<Offers>;
	/** Makes a session, with the project's own defaults for what isn't said; it does nothing until told. */
	open(session: NewSession, context: Context): Promise<SessionId>;
	rename(session: SessionId, name: string, context: Context): Promise<void>;
	/** Turns the `write` and `edit` tools off in `session`. Safe to repeat. */
	disarm(session: SessionId, context: Context): Promise<void>;
	/**
	 * Gives `session` instructions of its own, called `name`. They are part of each request to its model, so no compaction sums
	 * them up. Once for each session, however often it is asked.
	 */
	instruct(session: SessionId, name: string, text: string, context: Context): Promise<void>;
	/** Puts `text` in front of the session's agent; the same `id` is placed once. */
	tell(session: SessionId, text: string, id: string, context: Context): Promise<void>;
	standing(session: SessionId, context: Context): Promise<Standing>;
	/** Whether `session` works now, as its row says: asked of one at rest too, as that wakes nothing. */
	busy(session: SessionId, context: Context): Promise<boolean>;
	/** Whether `session` works now, as its worker says, which knows it first; not for one that is archived or removed. */
	atWork(session: SessionId, context: Context): Promise<boolean>;
	/** Pi's word for why `session`'s last run failed (`""`: it gave none). */
	failure(session: SessionId, context: Context): Promise<string>;
	stop(session: SessionId, context: Context): Promise<void>;
	/** Archives `session`, never removes it. Safe to repeat. */
	archive(session: SessionId, context: Context): Promise<void>;
	whereIs(session: SessionId, context: Context): Promise<Whereabouts>;
	/** Brings `session` back from the archive, as whoever calls in `ctx`; it stays there if their role doesn't let them. */
	bringBack(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};

/** Makes a desk for one object, in its factory. */
export type DeskOf = (self: Pick<Self<PiRoamPrincipal>, "registry">) => Desk;

/** The tools a session that only judges has no use for. `bash` stays: it reads git and GitHub with it. */
const OFF: readonly CodingSwitch[] = ["write", "edit"];

/** Pi itself. Every call runs as the server, which every place lets in; who may ask is checked before. */
export const piDesk: DeskOf = (self) => {
	const runtime = self.registry(ServerRuntime);
	const asServer = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, context: Context) =>
		runtime.value.host.root(run, context);
	/** What every list shows of `session` (`undefined`: it is gone; `null`: nothing yet). */
	const summaryOf = async (session: SessionId, ctx: Ctx<PiRoamPrincipal>) => {
		const [facts] = await (await ctx.get(Things, {})).factsOf({ rows: [session] }, ctx);
		// The session kind's own summary: `Things` answers every kind's, untyped.
		return facts === undefined ? undefined : (facts.summary as SessionSummary | null);
	};
	return {
		projectOf: (board, context) =>
			asServer(async (ctx) => {
				let at: WorkspaceId | null = (await ctx.get(ThingPlace, { thing: board })).workspace.value;
				while (at !== null) {
					const { kind, parent }: { kind: string; parent: WorkspaceId | null } = await infoOf(at, ctx);
					if (kind === Project.name) return at;
					at = parent;
				}
				return null;
			}, context),
		homeOf: (board, context) =>
			asServer(async (ctx) => (await ctx.get(ThingPlace, { thing: board })).workspace.value, context),
		nameOf: (board, context) =>
			asServer(async (ctx) => (await (await ctx.get(Things, {})).nameOf({ thing: board }, ctx)) ?? "", context),
		isOnlyBoard: (board, project, context) =>
			asServer(async (ctx) => {
				const boards = await listedIn(project, BoardKind.name, ctx);
				return boards.every(({ thing }) => thing === board);
			}, context),
		mayStart: (person, project, context) =>
			asServer(async (ctx) => {
				const callerKey = callerKeyOf({ kind: "person", person });
				const things = await ctx.get(Things, {});
				const answer = await things.answerOf({ workspace: project, thing: project, callerKey }, ctx);
				// Move is an Editor's at a workspace, as making a session in it is.
				return answer?.ticks.includes("move") === true;
			}, context),
		mayMerge: (person, board, context) =>
			asServer(async (ctx) => {
				const callerKey = callerKeyOf({ kind: "person", person });
				const home = (await ctx.get(ThingPlace, { thing: board })).workspace.value;
				const answer = await (await ctx.get(Things, {})).answerOf(
					{ workspace: home, thing: board, callerKey },
					ctx,
				);
				return answer?.ticks.includes("merge") === true;
			}, context),
		offers: (project, context) =>
			asServer(async (ctx) => {
				const models = await ctx.get(SessionModels, { workspace: project, agents: "new" });
				await until(models.complete, (complete) => complete, ctx);
				const rows = await withTicks(models, "worker")!.list({}, ctx);
				return { rows, preset: (await nearestDefaults(project, ctx)).model };
			}, context),
		open: ({ project, person, name, model, at, once }, context) =>
			asServer(async (ctx) => {
				const made = once === true ? await namedIn(project, name, ctx) : undefined;
				if (made !== undefined) return made;
				const { workspace } = await makeWorkspace(
					await ctx.get(Things, {}),
					SessionWorkspace,
					{
						workspace: project,
						name,
						input: {
							...(model === null ? {} : { model }),
							...(at === undefined ? {} : { location: { kind: "folder", location: at } }),
						},
						by: { kind: "person", person },
					},
					ctx,
				);
				return sessionOf(workspace);
			}, context),
		rename: (session, name, context) =>
			asServer(async (ctx) => {
				await withTicks(await ctx.get(Workspace, { workspace: session }), "rename")!.setName({ name }, ctx);
			}, context),
		disarm: (session, context) =>
			asServer(async (ctx) => {
				// The nearest one shown applies. None: the session has no coding tools at all, and gets none here.
				const nearest = (await listedIn(session, CodingToolsKind.name, ctx)).findLast((row) => !row.hidden);
				if (nearest === undefined) return;
				const tools = await ctx.get(CodingToolsKind.contract, { workspace: session, thing: nearest.thing });
				const now = withTicks(tools, "read")!;
				const disabled = [...new Set([...now.disabled.value, ...OFF])];
				if (disabled.length === now.disabled.value.length) return;
				// One nearer than the project's replaces it whole, so it keeps what is off there and its limits.
				await makeThing(
					await ctx.get(Things, {}),
					CodingToolsKind,
					{
						workspace: session,
						name: "Coding tools",
						input: { disabled, maxLines: now.maxLines.value, maxBytes: now.maxBytes.value },
						by: { kind: "plugin", plugin: issueCrunchPlugin.name },
					},
					ctx,
				);
			}, context),
		instruct: (session, name, text, context) =>
			asServer(async (ctx) => {
				await makeThing(
					await ctx.get(Things, {}),
					InstructionsKind,
					{
						workspace: session,
						name,
						input: { text },
						by: { kind: "plugin", plugin: issueCrunchPlugin.name },
						// The key makes one thing of it.
						key: `${issueCrunchPlugin.name}.rules ${session}`,
					},
					ctx,
				);
			}, context),
		tell: (session, text, id, context) =>
			asServer(async (ctx) => {
				const control = await ctx.get(SessionControl, { session });
				const author = { kind: "plugin", plugin: issueCrunchPlugin.name, name: "Issue Crunch" } as const;
				await control.send({ text, author, requestId: id, whenBusy: "steer" }, ctx);
			}, context),
		standing: (session, context) =>
			asServer(async (ctx) => {
				const before = await summaryOf(session, ctx);
				if (before === undefined) return "gone";
				if (before === null || works(before)) return "busy";
				// The facts come a moment after the run: the worker itself says whether one is under way.
				const { state } = await (await ctx.get(SessionControl, { session })).answer({}, ctx);
				if (state === "working") return "busy";
				return (await summaryOf(session, ctx))?.run ?? "gone";
			}, context),
		busy: (session, context) =>
			asServer(async (ctx) => {
				const now = await summaryOf(session, ctx);
				return now !== undefined && now !== null && works(now);
			}, context),
		atWork: (session, context) =>
			asServer(async (ctx) => {
				const now = await summaryOf(session, ctx);
				if (now === undefined) return false;
				if (now !== null && works(now)) return true;
				return (await (await ctx.get(SessionControl, { session })).answer({}, ctx)).state === "working";
			}, context),
		failure: (session, context) => asServer(async (ctx) => (await summaryOf(session, ctx))?.reason ?? "", context),
		stop: (session, context) =>
			asServer(async (ctx) => {
				await (await ctx.get(SessionControl, { session })).stop({}, ctx);
			}, context),
		archive: (session, context) =>
			asServer(async (ctx) => {
				const [now] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
				if (now === undefined || now.archived) return;
				const { parent } = await infoOf(session, ctx);
				// A session lives right below a place, never at the top.
				const above = await ctx.get(Workspace, { workspace: parent! });
				// The server has every tick; archiving is Move's, on the place above.
				await withTicks(above, "move")!.archiveWorkspace({ workspace: session, archived: true }, ctx);
			}, context),
		whereIs: (session, context) =>
			asServer(async (ctx) => {
				const [now] = await (await ctx.get(Things, {})).archivedOf({ workspaces: [session] }, ctx);
				return now === undefined ? "gone" : now.archived ? "archived" : "there";
			}, context),
		bringBack: async (session, ctx) => {
			try {
				const { parent } = await ctx.get(ArchivedPlace, { workspace: session });
				const above = await ctx.get(Workspace, { workspace: parent.value });
				await withTicks(above, "move")?.archiveWorkspace({ workspace: session, archived: false }, ctx);
			} catch (error) {
				// Not archived, or nothing they may bring back.
				if (!isChordError(error, "forbidden")) throw error;
			}
		},
	};
};

/** The things of `kind` that `workspace` has or gets from above, the nearest last. */
async function listedIn(workspace: WorkspaceId, kind: KindName, ctx: Ctx<PiRoamPrincipal>) {
	const watch = await (await ctx.get(ThingsList, { workspace, kind, from: "" })).list.watch(ctx);
	await watch.stop();
	return watch.value.rows;
}

function works({ busy, run }: SessionSummary): boolean {
	return busy > 0 || run === "busy";
}

/** The session right below `project` that is called `name`. */
async function namedIn(project: WorkspaceId, name: string, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId | undefined> {
	const watch = await (await ctx.get(Workspace, { workspace: project })).children.watch(ctx);
	await watch.stop();
	const row = watch.value.rows.find((one) => one.kind === SessionWorkspace.name && one.name === name);
	return row === undefined ? undefined : sessionOf(row.workspace);
}

/** A workspace's kind and the workspace it is in. */
async function infoOf(
	workspace: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly kind: string; readonly parent: WorkspaceId | null }> {
	const held = await ctx.get(Workspace, { workspace });
	const { kind, parent } = held.info.value;
	held.release();
	return { kind, parent };
}
