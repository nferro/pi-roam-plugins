// Where triage sessions report (`TriageReports`), on the server. It lets in agents only, each as its own session, and the
// store refuses a session the issue was not given to.
import {
	type Admission,
	allow,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { TriageReports } from "./contract.ts";
import { TriageStore } from "./triage-store.ts";
import { lacks } from "./verdicts.ts";

const AGENT: Admission<Record<string, never>> = allow({});
const NOT_AGENT: Admission<never> = deny("issue-crunch: only a triage session's agents report verdicts");

/** Serves `TriageReports` on `host`. */
export function serveReports(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		TriageReports,
		({ board }, principal, _admitted, self) => {
			const store = self.get(TriageStore, {});
			return {
				report: async (report, ctx) => {
					// Admitted: a session's worker, whose agents act through it.
					if (principal.kind !== "worker") throw invalid("args", "issue-crunch: no session reports this");
					const missing = lacks(report.issue, report);
					if (missing !== undefined) throw invalid("args", `issue-crunch: ${missing}`);
					return store.report({ board, session: principal.session, report }, ctx);
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "worker" ? AGENT : NOT_AGENT) },
	);
}
