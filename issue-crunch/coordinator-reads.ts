// Where a board's coordinator reads a board it has no role on (`CoordinatorReads`), on the server: one that lives in a session,
// beside the coordinator's own. It gives just what Read gives, to the session that is the board's coordinator now, and to no other.
import {
	type Admission,
	allow,
	constant,
	deny,
	type FacetHost,
	forbidden,
	type PiRoamPrincipal,
	ThingPlace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { nowOf } from "./board-now.ts";
import { BoardKind, CoordinatorReads } from "./contract.ts";
import { CoordinatorStore } from "./coordinator-store.ts";

const AGENT: Admission<Record<string, never>> = allow({});
const NOT_AGENT: Admission<never> = deny("issue-crunch: only a board's coordinator reads it here");

/** Serves `CoordinatorReads` on `host`. */
export function serveCoordinatorReads(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		CoordinatorReads,
		({ board }, principal, _admitted, self) => {
			const store = self.get(CoordinatorStore, {});
			const runtime = self.registry(ServerRuntime);
			return {
				now: async (_args, ctx) => {
					const [row] = (await store.coordinators.one.page({ board }, 1, ctx)).items;
					if (principal.kind !== "worker" || row === undefined || row.session !== principal.session) {
						throw forbidden(`issue-crunch: this session is not the coordinator of board ${board}`);
					}
					// As the server, which every place lets in.
					return runtime.value.host.root(async (server) => {
						const workspace = (await server.get(ThingPlace, { thing: board })).workspace.value;
						const read = withTicks(await server.get(BoardKind.contract, { workspace, thing: board }), "read");
						if (read === undefined) throw forbidden(`issue-crunch: board ${board} can't be read`);
						return nowOf(read);
					}, ctx);
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "worker" ? AGENT : NOT_AGENT) },
	);
}
