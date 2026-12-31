// Brings a pull request's commit into the clone that reviewers read, for the people a review runs for. It writes no branch of
// a person's and no file: a reviewer reads it from git.
import type { Context, PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { isPlainBranch } from "./branches.ts";
import type { PlaceRow } from "./coding-store.ts";
import type { ReviewTrouble } from "./contract.ts";
import { endOf, fetchOrigin, gitWith } from "./git.ts";
import { commandsFor, type Machines } from "./machine.ts";
import type { At } from "./reviews.ts";
import type { Turns } from "./turns.ts";
import { cloneAt } from "./whose.ts";

/** What fetching for reviews works with, the same for the loop and for where reviewers report. */
export type Fetcher = { readonly machines: Machines; readonly fetches: Turns; readonly pauseMs: number };

/** What to bring: pull request `pull` as `at`, into the clone of `place`, for `by`. */
export type Wanted = {
	readonly pull: number;
	readonly at: At;
	readonly place: PlaceRow;
	readonly project: WorkspaceId;
	readonly by: PersonId;
};

/** Brings what is `wanted`; answers what failed, `undefined` once it is there. Rejects when the machine is out of reach. */
export async function bringPull(
	{ machines, fetches, pauseMs }: Fetcher,
	{ pull, at: { head, base }, place, project, by }: Wanted,
	context: Context,
): Promise<ReviewTrouble | undefined> {
	const { board, workplace } = place;
	const { machine, repository } = workplace;
	// Its name goes into a brief and to git.
	if (!isPlainBranch(base)) return { step: "base", detail: base };
	const commands = commandsFor(machines, { board, project, machine }, { queuer: by, setter: place.by });
	const { git, slow } = gitWith(commands, context, context);
	const clone = await cloneAt(git, repository);
	if ("code" in clone) return { step: "clone", detail: endOf(clone) };
	// GitHub keeps every pull request there, also one from a fork.
	const also = [`refs/pull/${pull}/head`];
	const fetched = await fetchOrigin(slow, { machine, repository, clone, fetches, pauseMs, also }, context);
	if (fetched.code !== 0) return { step: "fetch", detail: endOf(fetched) };
	for (const commit of [head, `refs/remotes/origin/${base}`]) {
		const has = await git(["rev-parse", "--verify", "--quiet", `${commit}^{commit}`], repository);
		if (has.code !== 0) return { step: "head", detail: commit };
	}
	return undefined;
}
