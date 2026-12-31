// Commands on a machine. The server may use every machine, so this is where people's rights count: nothing runs unless
// every person it runs for may use that machine in the project at that moment. `Machines` is a seam of its own, so the tests
// need no Pi for it (`test/fake-machines.ts`).
import {
	arr,
	awaitWithContext,
	bool,
	type Context,
	type Ctx,
	callerKeyOf,
	type FacetHost,
	int,
	lit,
	map,
	method,
	obj,
	oneOf,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	type Self,
	type Static,
	str,
	ThingPlace,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type ExecutionEnv, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineHost,
	machineAnswer,
	machineAvailable,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import type { BoardId } from "./contract.ts";
import { issueCrunchPlugin } from "./plugin.ts";

/** A machine as a board's project has it. */
export type Site = { readonly board: BoardId; readonly project: WorkspaceId; readonly machine: MachineId };

/** The people a command runs for: who queued the issue, and who set where agents work. */
export type RunsFor = { readonly queuer: PersonId; readonly setter: PersonId };

export type CommandOptions = {
	readonly cwd: string;
	readonly env?: Readonly<Record<string, string>>;
	readonly seconds: number;
	/** What it prints is wanted: once it succeeded, `said` is that alone, without its warnings. */
	readonly asks?: boolean;
	/** As `asks`, but all of what it prints is wanted, not only the end. */
	readonly whole?: boolean;
};

/**
 * What a command came to: its exit code (`"late"`: it ran out of time) and the end of all it said. For one whose `whole` answer
 * was asked, `warned` is what it said beside that, and `cut` whether that answer was too long and lacks its end.
 */
export type Ran = {
	readonly code: number | "late";
	readonly said: string;
	readonly warned?: string;
	readonly cut?: boolean;
};

/** What is at a path. */
export const Found = oneOf("nothing", "folder", "link", "file");
export type Found = Static<typeof Found>;

export type Machines = {
	/** Whether `person` may code on the board, start sessions in the project and use the machine there. */
	mayUse(person: PersonId, site: Site, context: Context): Promise<boolean>;
	/** Runs program `argv[0]` with the rest as its arguments, never through a shell. Rejects when it can't start. */
	run(site: Site, argv: readonly string[], options: CommandOptions, context: Context): Promise<Ran>;
	look(site: Site, path: string, context: Context): Promise<Found>;
	/** What each of `paths` is, how long, and when it was last written, in one word each; `NO_STAMP`: nothing is there. */
	stamps(site: Site, paths: readonly string[], context: Context): Promise<readonly string[]>;
	/** Whether the project has the machine, for whomever and however it can be reached now. */
	has(at: Pick<Site, "project" | "machine">, context: Context): Promise<boolean>;
};

/** Makes the machines for one object, in its factory. */
export type MachinesOf = (self: Pick<Self<PiRoamPrincipal>, "registry">) => Machines;

/** A person a command would run for may not use the machine. */
export class NotAllowed extends Error {
	readonly who: keyof RunsFor;

	constructor(who: keyof RunsFor) {
		super(`the ${who} may not use this machine`);
		this.who = who;
	}
}

/** A machine's commands, for the people of one run. */
export type Commands = {
	run(argv: readonly string[], options: CommandOptions, context: Context): Promise<Ran>;
	look(path: string, context: Context): Promise<Found>;
	/** `Machines.stamps`, for any number of paths. */
	stamps(paths: readonly string[], context: Context): Promise<readonly string[]>;
};

/**
 * The commands of `site` for `people`, who are checked before each one: a role taken back stops the next. A machine that
 * doesn't answer keeps nobody waiting who gave up.
 */
export function commandsFor(machines: Machines, site: Site, people: RunsFor): Commands {
	const check = async (context: Context) => {
		for (const who of ["queuer", "setter"] as const) {
			if (!(await machines.mayUse(people[who], site, context))) throw new NotAllowed(who);
		}
	};
	return {
		run: async (argv, options, context) => {
			await check(context);
			return awaitWithContext(machines.run(site, argv, options, context), context);
		},
		look: async (path, context) => {
			await check(context);
			return awaitWithContext(machines.look(site, path, context), context);
		},
		stamps: async (paths, context) => {
			const all: string[] = [];
			for (let from = 0; from < paths.length; from += STAMPS_AT_ONCE) {
				await check(context);
				const some = paths.slice(from, from + STAMPS_AT_ONCE);
				all.push(...(await awaitWithContext(machines.stamps(site, some, context), context)));
			}
			return all;
		},
	};
}

/** Runs `argv` on the machine whose environment is `env`. */
export async function runOn(
	env: ExecutionEnv,
	argv: readonly string[],
	{ cwd, env: variables = {}, seconds, asks = false, whole = false }: CommandOptions,
	context: Context,
): Promise<Ran> {
	let said = "";
	let answer = "";
	let warned = "";
	let cut = false;
	const onOutput = (text: string, _context: Context, { stream }: { readonly stream: "stdout" | "stderr" }) => {
		said = (said + text).slice(-SAID_MAX);
		if (stream === "stderr") warned = (warned + text).slice(-SAID_MAX);
		else if (!whole) answer = (answer + text).slice(-SAID_MAX);
		else if (answer.length + text.length <= WHOLE_MAX) answer += text;
		else cut = true;
	};
	// With a window the streams come mixed.
	const window = asks || whole ? {} : { window: WINDOW };
	const options = { cwd, env: { ...variables }, timeout: seconds, onOutput, ...window };
	const result = await env.exec(argv, options, context);
	if (result.ok) {
		const code = result.value.exitCode;
		// What went wrong is not to be looked for among all that it answered.
		if (whole) return { code, said: code === 0 ? answer : warned || said, warned, cut };
		return { code, said: asks && code === 0 ? answer : said };
	}
	context.abortSignal?.throwIfAborted();
	if (result.error.code === "timeout") return { code: "late", said };
	throw result.error;
}

/** What is at `path` on the machine whose environment is `env`; a link is one, wherever it leads. */
export async function lookOn(env: ExecutionEnv, path: string, context: Context): Promise<Found> {
	const info = await env.fileInfo(path, context);
	if (info.ok) return info.value.kind === "directory" ? "folder" : info.value.kind === "symlink" ? "link" : "file";
	if (info.error.code === "not_found" || info.error.code === "not_directory") return "nothing";
	throw info.error;
}

/** In place of a stamp: nothing is at that path. */
export const NO_STAMP = "none";

/** How many paths are asked about at once in one call, and how many of those side by side. */
const STAMPS_AT_ONCE = 500;
const SIDE_BY_SIDE = 25;

/** The stamps of `paths` on the machine whose environment is `env`; a link's is its own, wherever it leads. */
export async function stampsOn(env: ExecutionEnv, paths: readonly string[], context: Context): Promise<string[]> {
	const stamps: string[] = [];
	for (let from = 0; from < paths.length; from += SIDE_BY_SIDE) {
		const infos = paths.slice(from, from + SIDE_BY_SIDE).map((path) => env.fileInfo(path, context));
		for (const info of await Promise.all(infos)) {
			if (info.ok) stamps.push(`${info.value.kind} ${info.value.size} ${info.value.mtimeMs}`);
			else if (info.error.code === "not_found" || info.error.code === "not_directory") stamps.push(NO_STAMP);
			// Neither a file, a folder nor a link: it holds nothing.
			else if (info.error.code === "invalid") stamps.push("special");
			else throw info.error;
		}
	}
	return stamps;
}

/** The most of a command's output that is kept: its end. */
const SAID_MAX = 4_000;

/** The most of an answer that is kept whole: the list of every file of a large repository. */
const WHOLE_MAX = 32_000_000;

/** What is kept of an output while it comes in, so a talkative one costs no memory and little of a slow link. */
const WINDOW = { maxBytes: 16_000, maxLines: 200, minIntervalMs: 1_000, bytesPerSecond: 100_000 };

const RAN = obj({ code: union([int(), lit("late")]), said: str(), warned: opt(str()), cut: opt(bool()) });
const ON_MACHINE = { project: WorkspaceId, machine: MachineId };

/**
 * What reaches the machines: an object of its own, asked for at each use, so a Pi without the plugin that keeps the machines
 * still has its boards and triage. It checks nobody: `commandsFor` does, before it is asked.
 */
const Reach = issueCrunchPlugin.local("reach", {
	version: 2,
	params: {},
	members: {
		run: method(
			obj({
				...ON_MACHINE,
				argv: arr(str()),
				cwd: str(),
				env: map(str()),
				seconds: int(),
				asks: bool(),
				whole: bool(),
			}),
			RAN,
		),
		look: method(obj({ ...ON_MACHINE, path: str() }), Found),
		stamps: method(obj({ ...ON_MACHINE, paths: arr(str()) }), arr(str())),
	},
});

/** Serves `Reach` on `host`. */
export function serveReach(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Reach, (_params, self) => {
		const things = self.get(Things, {});
		const connections = self.registry(MachineConnections);
		/** The machine's host, reached anew for each use: one kept may be closed. */
		const reach = async (project: WorkspaceId, machine: MachineId, context: Context): Promise<MachineHost> => {
			const found = await reachMachine(things, connections.value, project, machine, context);
			if (found === undefined) throw new Error("the project has no such machine");
			return found;
		};
		return {
			run: async ({ project, machine, argv, ...options }, ctx) =>
				runOn((await reach(project, machine, ctx)).env, argv, options, ctx),
			look: async ({ project, machine, path }, ctx) => lookOn((await reach(project, machine, ctx)).env, path, ctx),
			stamps: async ({ project, machine, paths }, ctx) =>
				stampsOn((await reach(project, machine, ctx)).env, paths, ctx),
		};
	});
}

/** The machines of Pi itself. */
export const piMachines: MachinesOf = (self) => {
	const runtime = self.registry(ServerRuntime);
	const asServer = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, context: Context) =>
		runtime.value.host.root(run, context);
	return {
		mayUse: (person, { board, project, machine }, context) =>
			asServer(async (ctx) => {
				const caller = { kind: "person", person } as const;
				const callerKey = callerKeyOf(caller);
				const things = await ctx.get(Things, {});
				const home = (await ctx.get(ThingPlace, { thing: board })).workspace.value;
				const onBoard = await things.answerOf({ workspace: home, thing: board, callerKey }, ctx);
				const inProject = await things.answerOf({ workspace: project, thing: project, callerKey }, ctx);
				const onMachine = await machineAnswer(things, project, machine, caller, ctx);
				return (
					onBoard?.ticks.includes("code") === true &&
					// Move is an Editor's at a workspace, as making a session in it is.
					inProject?.ticks.includes("move") === true &&
					onMachine !== undefined &&
					machineAvailable(caller, onMachine)
				);
			}, context),
		run: ({ project, machine }, argv, { cwd, env = {}, seconds, asks = false, whole = false }, context) =>
			asServer(
				async (ctx) =>
					(await ctx.get(Reach, {})).run(
						{ project, machine, argv: [...argv], cwd, env: { ...env }, seconds, asks, whole },
						ctx,
					),
				context,
			),
		look: ({ project, machine }, path, context) =>
			asServer(async (ctx) => (await ctx.get(Reach, {})).look({ project, machine, path }, ctx), context),
		stamps: ({ project, machine }, paths, context) =>
			asServer(
				async (ctx) => (await ctx.get(Reach, {})).stamps({ project, machine, paths: [...paths] }, ctx),
				context,
			),
		has: ({ project, machine }, context) =>
			asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				return (await machineAnswer(things, project, machine, { kind: "server" }, ctx)) !== undefined;
			}, context),
	};
};
