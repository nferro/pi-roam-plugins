// Makes a board's coordinator session, and finds it again: one for each board, however many press at once. Each step is stored
// before the next (`coordinator-store.ts`) and can be repeated, so a press after a restart in the middle goes on where the last
// one stopped, with the same session.
import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	contribute,
	type FacetHost,
	forbidden,
	isChordError,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type SessionId,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { BoardId, Workplace } from "./contract.ts";
import { FIRST_QUESTION, RULES_NAME, rulesOf } from "./coordinator-rules.ts";
import { type CoordinatorRow, CoordinatorStore } from "./coordinator-store.ts";
import type { Desk, DeskOf } from "./desk.ts";
import type { Machines, MachinesOf } from "./machine.ts";
import { messages } from "./messages.ts";
import { coordinatorModel } from "./models.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import { bounded, wordsOf } from "./standings.ts";
import { Turns } from "./turns.ts";

type Parts = {
	readonly store: Reference<typeof CoordinatorStore>;
	readonly desk: Desk;
	readonly machines: Machines;
};

/** Whose coordinator, and who pressed. `place`: where the board's agents work (`undefined`: nobody said yet). */
export type Asked = {
	readonly board: BoardId;
	readonly repo: string;
	readonly by: PersonId;
	readonly place: Pick<Workplace, "machine" | "repository"> | undefined;
};

/** What a coordinator can be made with, once nothing speaks against it. */
type Means = { readonly project: WorkspaceId; readonly model: ModelChoice };

/** Serves the making of coordinators on `host`: an object of its own, which outlives the page of whoever pressed. */
export function serveCoordinating(
	host: FacetHost<PiRoamPrincipal>,
	{ deskOf, machinesOf }: { readonly deskOf: DeskOf; readonly machinesOf: MachinesOf },
): Coordinating {
	const coordinating = new Coordinating();
	contribute(host, issueCrunchPlugin.id("coordinating"), (self) => {
		const parts = { store: self.get(CoordinatorStore, {}), desk: deskOf(self), machines: machinesOf(self) };
		self.onLive(async () => coordinating.begin(parts));
	});
	return coordinating;
}

export class Coordinating {
	/** One press at a time for each board: the next one finds what the one before made. */
	readonly #turns = new Turns();
	readonly #live = Promise.withResolvers<void>();
	#parts: Parts | undefined;

	/** Works with `parts` from here on. */
	begin(parts: Parts): void {
		this.#parts = parts;
		this.#live.resolve();
	}

	/** Answers the board's coordinator session: the one there is, brought back if it is archived, or a new one. */
	open(asked: Asked, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId> {
		return this.#alone(asked.board, ctx, (parts) => found(parts, asked, ctx));
	}

	/** Archives `seen` and answers a new one. Where that is not the board's any more, someone else pressed before. */
	renew(asked: Asked, seen: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId> {
		return this.#alone(asked.board, ctx, async (parts) => {
			const row = await rowOf(parts, asked);
			if (row?.ready !== true || row.session !== seen) return found(parts, asked, ctx);
			// First whether another can be made: else the board would be left without one.
			const means = await meansFor(parts, asked);
			return made(parts, asked, means, await begun(parts, asked, seen));
		});
	}

	/** Runs `work` after the others of `board`, and to its end: whoever closes the page meanwhile leaves nothing half made. */
	#alone<T>(board: BoardId, ctx: Context, work: (parts: Parts) => Promise<T>): Promise<T> {
		const mine = this.#turns.take(board, async () => {
			await this.#live.promise;
			return work(this.#parts!);
		});
		return awaitWithContext(mine, ctx);
	}
}

/** What the steps run in: not the call of the person who pressed, which ends with their page. */
const context = BACKGROUND_CONTEXT;

/** The board's row, if it is for the repository the board follows. */
async function rowOf({ store }: Parts, { board, repo }: Asked): Promise<CoordinatorRow | undefined> {
	const [row] = (await store.coordinators.one.page({ board }, 1, context)).items;
	return row?.repo === repo ? row : undefined;
}

function begun({ store }: Parts, { board, repo, by }: Asked, old = "" as SessionId): Promise<CoordinatorRow> {
	return store.begin({ board, repo, by, turn: uuidv7(), old }, context);
}

async function found(parts: Parts, asked: Asked, ctx: Ctx<PiRoamPrincipal>): Promise<SessionId> {
	const { desk } = parts;
	const row = await rowOf(parts, asked);
	const whereIs = (session: SessionId) => bounded((inner) => desk.whereIs(session, inner), context);
	let where = row === undefined || row.session === "" ? undefined : await whereIs(row.session);
	if (row !== undefined && where === "archived") {
		// With the rights of the person who pressed, in their own call.
		await desk.bringBack(row.session, ctx);
		where = await whereIs(row.session);
		if (where === "archived") {
			throw forbidden(`issue-crunch: ${asked.by} may not bring back session ${row.session}`, {
				message: messages.message("coordinatorArchived"),
			});
		}
	}
	if (row?.ready === true && where === "there") return row.session;
	const means = await meansFor(parts, asked);
	// One that was cut short goes on; for one that was removed another is made.
	return made(parts, asked, means, row === undefined || where === "gone" ? await begun(parts, asked) : row);
}

/** What a coordinator is made with; refused, with why, when it can't be. */
async function meansFor({ desk, machines }: Parts, { board, by, place }: Asked): Promise<Means> {
	const project = await bounded((inner) => desk.projectOf(board, inner), context);
	if (project === null) {
		throw forbidden(`issue-crunch: board ${board} lives in no project`, {
			message: messages.message("coordinatorNeedsProject"),
		});
	}
	if (!(await bounded((inner) => desk.mayStart(by, project, inner), context))) {
		throw forbidden(`issue-crunch: ${by} is no Editor of ${project}`, {
			message: messages.message("coordinatorNeedsEditor"),
		});
	}
	if (place !== undefined && !(await machines.mayUse(by, { board, project, machine: place.machine }, context))) {
		throw forbidden(`issue-crunch: ${by} may not use machine ${place.machine} in ${project}`, {
			message: messages.message("codeNeedsMachine"),
		});
	}
	const model = coordinatorModel(await bounded((inner) => desk.offers(project, inner), context));
	if (model === null) {
		throw forbidden(`issue-crunch: no model for a coordinator is offered in ${project}`, {
			message: messages.message("coordinatorNeedsModel"),
		});
	}
	return { project, model };
}

/** Does all that is left of making the coordinator of `row`, from wherever that is; answers its session. */
async function made(parts: Parts, asked: Asked, means: Means, row: CoordinatorRow): Promise<SessionId> {
	try {
		return await finished(parts, asked, means, row);
	} catch (error) {
		// Refused with words for the person already.
		if (isChordError(error, "forbidden")) throw error;
		reportError(`issue-crunch: the coordinator of board ${asked.board} was not finished`, error, context);
		throw forbidden(`issue-crunch: the coordinator of board ${asked.board} was not finished`, {
			message: messages.message("coordinatorFailed", wordsOf(error)),
		});
	}
}

async function finished(
	{ store, desk }: Parts,
	{ board, repo, by, place }: Asked,
	{ project, model }: Means,
	{ turn, session: before, old }: CoordinatorRow,
): Promise<SessionId> {
	if (old !== "") {
		await putAway(desk, old);
		await store.replaced({ board, turn }, context);
	}
	let session = before;
	if (session === "") {
		const at = place === undefined ? {} : { at: { machine: place.machine, folder: place.repository } };
		// The name makes one session of it, however often it is asked for.
		const wanted = { project, person: by, name: `Coordinator (${turn})`, model, ...at, once: true } as const;
		const opened = await bounded((inner) => desk.open(wanted, inner), context);
		// Stored before anything else: from here on a restart goes on with this session, not with another.
		const counts = await store.opened({ board, turn, session: opened }, context);
		if (counts !== opened) await putAway(desk, opened);
		if (counts === null) {
			throw forbidden(`issue-crunch: the coordinator of board ${board} is not wanted any more`, {
				message: messages.message("coordinatorOver"),
			});
		}
		session = counts;
	}
	await bounded((inner) => desk.disarm(session, inner), context);
	// Before it is told anything: its first request has them.
	const rules = rulesOf({ board, repo, workspace: await bounded((inner) => desk.homeOf(board, inner), context) });
	await bounded((inner) => desk.instruct(session, RULES_NAME, rules, inner), context);
	await bounded((inner) => desk.tell(session, FIRST_QUESTION, `coordinator:${turn}`, inner), context);
	try {
		const isOnly = await bounded((inner) => desk.isOnlyBoard(board, project, inner), context);
		const name = isOnly ? "" : await bounded((inner) => desk.nameOf(board, inner), context);
		const called = name === "" ? "Coordinator" : `Coordinator: ${name}`;
		await bounded((inner) => desk.rename(session, called, inner), context);
	} catch (error) {
		// It works as well under its first name.
		reportError(`issue-crunch: session ${session} kept its first name`, error, context);
	}
	await store.ready({ board, turn }, context);
	return session;
}

/** Archives a session that another takes the place of. One that can't be archived stays where it is, and holds nothing up. */
async function putAway(desk: Desk, session: SessionId): Promise<void> {
	try {
		if ((await bounded((inner) => desk.whereIs(session, inner), context)) !== "there") return;
		if (await bounded((inner) => desk.busy(session, inner), context)) {
			await bounded((inner) => desk.stop(session, inner), context);
		}
		await bounded((inner) => desk.archive(session, inner), context);
	} catch (error) {
		reportError(`issue-crunch: session ${session} was left as it is`, error, context);
	}
}
