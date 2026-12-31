// What a commit's checks come to: read one by one, and held against GitHub's own word for them all. That says nothing of a
// workflow whose next job is yet to start, or that failed before it had any. Only what both call passed is. Pure.
import type { Pull } from "./contract.ts";

type Page<T> = { readonly pageInfo: { readonly hasNextPage: boolean }; readonly nodes: readonly T[] };

/** A run of a workflow; `null` where a check is another app's. */
type WorkflowRun = null | { readonly databaseId: number; readonly workflow: { readonly databaseId: number } };

type Suite = { readonly status: string; readonly conclusion: string | null; readonly workflowRun: WorkflowRun };

/** One check as GitHub gives it: a check run, or a status that some program set. */
export type CheckNode =
	| {
			readonly __typename: "CheckRun";
			readonly name: string;
			readonly databaseId: number;
			readonly status: string;
			readonly conclusion: string | null;
			readonly checkSuite: { readonly app: null | { readonly slug: string }; readonly workflowRun: WorkflowRun };
	  }
	| {
			readonly __typename: "StatusContext";
			readonly context: string;
			readonly state: string;
			readonly createdAt: string;
	  };

/**
 * A commit with its checks. `alone`: GitHub's word for them all. It has to be asked for under a name of its own: beside
 * `contexts` GitHub also counts what a later run took the place of. `checkSuites`: the workflows' runs as wholes, and other apps'.
 */
export type CommitNode = {
	readonly oid: string;
	readonly alone: null | { readonly state: string };
	readonly statusCheckRollup: null | { readonly contexts: Page<CheckNode> };
	readonly checkSuites: Page<Suite>;
};

/**
 * What a pull request's checks came to. `skipped`: the names of those that did not run, though GitHub counts them as passed.
 * `unclear`: nobody can tell, as there are more than one page holds, or GitHub's own word is another; they count as running.
 */
export type ChecksNow = {
	readonly checks: Pull["checks"];
	readonly skipped: readonly string[];
	readonly unclear: boolean;
};

/** What a check itself says. `cancelled`: it was cut short, which is a failure unless a later one takes its place. */
type Said = "passed" | "skipped" | "running" | "cancelled" | "failed";

const CONCLUSION: Readonly<Record<string, Said>> = {
	SUCCESS: "passed",
	NEUTRAL: "passed",
	SKIPPED: "skipped",
	CANCELLED: "cancelled",
};
const STATE: Readonly<Record<string, Said>> = { SUCCESS: "passed", PENDING: "running", EXPECTED: "running" };

const RUNNING: ChecksNow = { checks: "running", skipped: [], unclear: false };

/** What the checks of `commit` say about a pull request whose newest commit is `head`. */
export function checksOf(commit: CommitNode | undefined, head: string): ChecksNow {
	// GitHub is behind a push: what it has is about an older commit.
	if (commit?.oid !== head) return RUNNING;
	const { alone, statusCheckRollup, checkSuites } = commit;
	const contexts = statusCheckRollup?.contexts;
	if (contexts?.pageInfo.hasNextPage === true || checkSuites.pageInfo.hasNextPage)
		return { ...RUNNING, unclear: true };
	// Another app's suite stays queued for ever when that app has nothing to say: only a workflow's counts.
	const underWay = checkSuites.nodes.flatMap(({ status, workflowRun }) =>
		workflowRun === null || status === "COMPLETED" ? [] : [workflowRun],
	);
	const newest = newestOf(contexts?.nodes ?? []);
	const all = newest.map((node) => {
		const said = saidBy(node);
		if (said !== "cancelled") return said;
		// The later run of its workflow has not come to this check yet.
		const run = node.__typename === "CheckRun" ? node.checkSuite.workflowRun : null;
		const follows = underWay.some(
			(one) => one.workflow.databaseId === run?.workflow.databaseId && one.databaseId > run.databaseId,
		);
		return follows ? "running" : "failed";
	});
	const skipped = newest.flatMap((node) =>
		node.__typename === "CheckRun" && saidBy(node) === "skipped" ? [node.name] : [],
	);
	// Of this GitHub's word need not know: there may be no check that says so.
	if (failsUntold(checkSuites.nodes, contexts?.nodes ?? [])) return { checks: "failed", skipped: [], unclear: false };
	const github = alone === null ? "none" : (STATE[alone.state] ?? "failed");
	if (underWay.length > 0 && !all.includes("failed")) return RUNNING;
	const checks = all.includes("failed")
		? "failed"
		: all.includes("running")
			? "running"
			: all.length === 0
				? "none"
				: "passed";
	// One failed while others still run: what they come to is told once all are over.
	if (checks === "running" || (checks === "failed" && github === "running")) return RUNNING;
	return checks === github
		? { checks, skipped: [...new Set(skipped)].sort(), unclear: false }
		: { ...RUNNING, unclear: true };
}

/** Whether the newest run of some workflow did not succeed, and has no check among `nodes` to say so. */
function failsUntold(suites: readonly Suite[], nodes: readonly CheckNode[]): boolean {
	const told = new Set(nodes.map(runOf));
	return suites.some(({ status, conclusion, workflowRun: run }) => {
		if (run === null || status !== "COMPLETED" || told.has(run.databaseId)) return false;
		const said = CONCLUSION[conclusion ?? ""] ?? "failed";
		if (said === "passed" || said === "skipped") return false;
		return !suites.some(
			({ workflowRun: other }) =>
				other?.workflow.databaseId === run.workflow.databaseId && other.databaseId > run.databaseId,
		);
	});
}

/** A name GitHub may add later counts as failed: nothing is merged on a word nobody here knows. */
function saidBy(node: CheckNode): Said {
	if (node.__typename === "StatusContext") return STATE[node.state] ?? "failed";
	return node.status === "COMPLETED" ? (CONCLUSION[node.conclusion ?? ""] ?? "failed") : "running";
}

/**
 * Those of `nodes` that count: of each workflow's check of one name, the newest run's. Two checks of one name in the same run
 * are two jobs, and both count: GitHub itself leaves out what a run was tried again for.
 */
function newestOf(nodes: readonly CheckNode[]): CheckNode[] {
	const byName = new Map<string, CheckNode[]>();
	for (const node of nodes) {
		const key = keyOf(node);
		byName.set(key, [...(byName.get(key) ?? []), node]);
	}
	return [...byName.values()].flatMap((same) => {
		const last = same.reduce((newest, one) => (isLater(one, newest) ? one : newest));
		return same.filter((one) => one === last || (runOf(one) !== undefined && runOf(one) === runOf(last)));
	});
}

function keyOf(node: CheckNode): string {
	if (node.__typename === "StatusContext") return JSON.stringify(["status", node.context]);
	const { app, workflowRun } = node.checkSuite;
	return JSON.stringify([workflowRun?.workflow.databaseId ?? app?.slug ?? "", node.name]);
}

function isLater(one: CheckNode, than: CheckNode): boolean {
	if (one.__typename === "CheckRun" && than.__typename === "CheckRun") return one.databaseId > than.databaseId;
	if (one.__typename === "StatusContext" && than.__typename === "StatusContext") return one.createdAt > than.createdAt;
	return false;
}

function runOf(node: CheckNode): number | undefined {
	return node.__typename === "CheckRun" ? node.checkSuite.workflowRun?.databaseId : undefined;
}
