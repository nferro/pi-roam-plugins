// This device as a machine, its commands run by what Pi itself runs them with, so one that is ended takes its children
// along. Who may use it, and what happens around a command, is a test's to say.
import type { Context, PersonId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type CommandOptions, lookOn, type Machines, type Ran, runOn, type Site, stampsOn } from "../machine.ts";

export class FakeMachines implements Machines {
	/** Every command that ran, in order. */
	readonly ran: { readonly argv: readonly string[]; readonly site: Site; readonly options: CommandOptions }[] = [];
	readonly barred = new Set<PersonId>();
	/** Runs before each command; one that rejects stops it, as a machine out of reach does. */
	before: (argv: readonly string[]) => Promise<void> = async () => {};
	/** Runs after each command, before anyone knows how it went. */
	after: (argv: readonly string[]) => Promise<void> = async () => {};
	readonly #env = new NodeExecutionEnv({ cwd: "/" });

	/** The machines the project has no more. */
	readonly gone = new Set<MachineId>();

	async has({ machine }: Pick<Site, "machine">) {
		return !this.gone.has(machine);
	}

	async mayUse(person: PersonId, { machine }: Site) {
		return !this.barred.has(person) && !this.gone.has(machine);
	}

	stamps(_site: Site, paths: readonly string[], context: Context) {
		return stampsOn(this.#env, paths, context);
	}

	async run(site: Site, argv: readonly string[], options: CommandOptions, context: Context): Promise<Ran> {
		await this.before(argv);
		this.ran.push({ argv, site, options });
		const ran = await runOn(this.#env, argv, options, context);
		await this.after(argv);
		return ran;
	}

	look(_site: Site, path: string, context: Context) {
		return lookOn(this.#env, path, context);
	}
}
