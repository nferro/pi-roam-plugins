// A GitHub that answers the plugin's queries from what a test gives it, paging issues by 100 as GitHub does.
import type { Context } from "@earendil-works/pi-roam/v1";
import { type GitHub, GitHubFailed } from "../github.ts";

const PAGE = 100;

export function issueNode(
	number: number,
	{ labels = [], parent = null, blockedBy = 0, total = 0, completed = 0 }: Partial<IssueGiven> = {},
) {
	return {
		number,
		title: `Issue ${number}`,
		url: `u${number}`,
		labels: { nodes: labels.map((name) => ({ name })) },
		parent,
		subIssuesSummary: { total, completed },
		issueDependenciesSummary: { blockedBy },
	};
}
type IssueGiven = { labels: string[]; parent: object | null; blockedBy: number; total: number; completed: number };

export function pullNode(
	number: number,
	{ title = `Pull ${number}`, head = `branch-${number}`, body = "", labels = [], ...rest }: Partial<PullGiven> = {},
) {
	return {
		number,
		title,
		url: `p${number}`,
		body,
		isDraft: rest.draft ?? false,
		baseRefName: rest.base ?? "main",
		headRefName: head,
		headRefOid: rest.commit ?? commitOf(number),
		mergeable: rest.mergeable ?? "MERGEABLE",
		mergeStateStatus: rest.mergeState ?? "CLEAN",
		labels: { nodes: labels.map((name) => ({ name })) },
		closingIssuesReferences: { nodes: [] },
		commits: { nodes: [{ commit: checked(rest.commit ?? commitOf(number), rest) }] },
		state: rest.state ?? "OPEN",
		mergedAt: rest.mergedAt ?? null,
	};
}

/** A check of a commit: by `name`, in workflow `workflow`'s run `run`. The later one has the higher `id`. */
export type CheckGiven = {
	readonly name: string;
	readonly id: number;
	readonly run?: number;
	readonly workflow?: number;
	/** `null`: it isn't done. */
	readonly conclusion: string | null;
};

export const checkNode = ({ name, id, run = 1, workflow = 1, conclusion }: CheckGiven) => ({
	__typename: "CheckRun" as const,
	name,
	databaseId: id,
	status: conclusion === null ? "IN_PROGRESS" : "COMPLETED",
	conclusion,
	checkSuite: {
		app: { slug: "github-actions" },
		workflowRun: { databaseId: run, workflow: { databaseId: workflow } },
	},
});

/** A workflow run as a whole; `run` left out: another app's, which GitHub keeps as queued for ever. */
export const suiteNode = (status: string, run?: number, workflow = 1, conclusion = "SUCCESS") => ({
	status,
	conclusion: status === "COMPLETED" ? conclusion : null,
	workflowRun: run === undefined ? null : { databaseId: run, workflow: { databaseId: workflow } },
});

const CONCLUSION: Readonly<Record<string, string | null>> = { SUCCESS: "SUCCESS", FAILURE: "FAILURE", PENDING: null };

/** What GitHub says of commit `oid`'s checks: `runs`, or one that comes to `checks`. */
function checked(
	oid: string,
	{ checks = "SUCCESS", runs, suites = [], moreChecks = false, checkedAt = oid }: Partial<PullGiven>,
) {
	const one =
		checks !== null && checks in CONCLUSION
			? checkNode({ name: "unit", id: 1, conclusion: CONCLUSION[checks]! })
			: ({ __typename: "StatusContext", context: "ci", state: checks ?? "", createdAt: "2026-01-01" } as const);
	const contexts = { pageInfo: { hasNextPage: moreChecks }, nodes: runs?.map(checkNode) ?? [one] };
	return {
		oid: checkedAt,
		// Asked for beside the checks themselves, GitHub's word is another one: only this may be read.
		alone: checks === null ? null : { state: checks },
		statusCheckRollup: checks === null && runs === undefined ? null : { contexts },
		checkSuites: { pageInfo: { hasNextPage: false }, nodes: suites },
	};
}

/** A commit's whole name, made from a number. */
export const commitOf = (number: number) => number.toString(16).padStart(40, "0");
type PullGiven = {
	title: string;
	head: string;
	body: string;
	labels: string[];
	base: string;
	draft: boolean;
	commit: string;
	mergeable: string;
	mergeState: string;
	/** `null`: none ran. */
	checks: string | null;
	/** The checks one by one; `checks` stays GitHub's word for them all. */
	runs: readonly CheckGiven[];
	suites: readonly ReturnType<typeof suiteNode>[];
	/** There are more than GitHub gave. */
	moreChecks: boolean;
	/** The commit the checks are of, when that is not the newest. */
	checkedAt: string;
	state: string;
	mergedAt: string | null;
};

type Given = {
	readonly issues?: readonly ReturnType<typeof issueNode>[];
	readonly pulls?: readonly ReturnType<typeof pullNode>[];
	readonly merges?: readonly { number: number; title: string; body: string; base: string; at: string }[];
	/** When a branch was merged into the default one. */
	readonly reached?: Readonly<Record<string, string>>;
};

export function fakeGitHub({ issues = [], pulls = [], merges = [], reached = {} }: Given): GitHub {
	return async (query, variables) => {
		if (query.includes("search(")) {
			return {
				search: {
					nodes: merges.map(({ base, at, ...one }) => ({
						...one,
						url: `m${one.number}`,
						baseRefName: base,
						mergedAt: at,
					})),
				},
			};
		}
		if (query.includes("$base")) {
			const branches = Object.entries(variables).filter(([name]) => /^b\d+$/.test(name));
			return {
				repository: Object.fromEntries(
					branches.map(([name, branch]) => [
						name,
						{ nodes: reached[branch] === undefined ? [] : [{ mergedAt: reached[branch] }] },
					]),
				),
			};
		}
		const from = Number(variables.after ?? 0);
		const to = from + PAGE;
		return {
			repository: {
				defaultBranchRef: { name: "main" },
				issues: {
					nodes: issues.slice(from, to),
					pageInfo: { hasNextPage: to < issues.length, endCursor: String(to) },
				},
				pullRequests: { nodes: pulls.filter(({ state }) => state === "OPEN") },
			},
		};
	};
}

/** An issue as a fake repository keeps it. */
type FakeIssue = {
	title?: string;
	labels: string[];
	blockedBy?: number;
	readonly parent?: number;
	open: boolean;
	readonly comments: { body: string; viewerDidAuthor: boolean }[];
};

/** A write a fake repository was asked for: the mutation's name, and its variables exactly as they came. */
export type Write = { readonly name: string; readonly variables: Readonly<Record<string, string | number>> };

/** The labels a fake repository has. */
const LABELS = ["needs-triage", "needs-info", "ready-for-agent", "ready-for-human", "bug"];

/** A repository that changes when it is written to, and keeps every write. `before`: runs ahead of each one. */
export class FakeRepository {
	readonly issues = new Map<number, FakeIssue>();
	readonly writes: Write[] = [];
	labels: readonly string[] = LABELS;
	pulls: readonly ReturnType<typeof pullNode>[] = [];
	/** The pull requests from another repository, by number. */
	forks: readonly number[] = [];
	merges: NonNullable<Given["merges"]> = [];
	/** Runs ahead of each read. */
	reading: (context: Context) => Promise<void> = async () => {};
	before: (write: Write, context: Context) => Promise<void> = async () => {};
	/** Runs after a merge, before anyone hears of it. */
	answered: (write: Write, context: Context) => Promise<void> = async () => {};
	/** Runs once a pull request was read, before anyone hears the answer. */
	hearing: (number: number) => Promise<void> = async () => {};
	/** Hears every query as it is sent. */
	asked: (query: string) => void = () => {};

	constructor(issues: readonly { number: number; labels?: string[]; parent?: number }[]) {
		for (const { number, labels = [], ...rest } of issues) {
			this.issues.set(number, { ...rest, labels, open: true, comments: [] });
		}
	}

	readonly github: GitHub = async (query, variables, context) => {
		this.asked(query);
		if (query.startsWith("mutation")) return this.#write(query, variables, context);
		if (query.includes("issue(number: $number)")) return this.#read(variables);
		await this.reading(context);
		if (query.includes("pullRequest(number: $number)")) {
			const answer = this.#pull(Number(variables.number));
			await this.hearing(Number(variables.number));
			return answer;
		}
		const open = [...this.issues].filter(([, issue]) => issue.open);
		const issues = open.map(([number, { title, labels, blockedBy = 0, parent }]) => ({
			...issueNode(number, { labels, blockedBy, parent: parent === undefined ? null : EPIC(parent) }),
			...(title === undefined ? {} : { title }),
		}));
		return fakeGitHub({ issues, pulls: this.pulls, merges: this.merges })(query, variables, context);
	};

	/** Merges as GitHub does: the very commit asked for, or not at all. Its own rules are a test's to add, in `before`. */
	#merge({ pull: id, head }: Write["variables"]) {
		const pull = this.pulls.find(({ number }) => `pull:${number}` === id)!;
		if (pull.headRefOid !== head) {
			const said = "Head branch was modified. Review and try the merge again.";
			throw new GitHubFailed("failed", "gh failed (1)", said);
		}
		if (pull.state !== "OPEN") throw new GitHubFailed("failed", "gh failed (1)", "Pull Request is not mergeable");
		this.pulls = this.pulls.map((one) =>
			one === pull ? { ...one, state: "MERGED", mergedAt: new Date().toISOString() } : one,
		);
		return { mergePullRequest: { pullRequest: { state: "MERGED" } } };
	}

	#pull(number: number) {
		const pull = this.pulls.find((one) => one.number === number);
		// As `gh` answers for a number GitHub doesn't know.
		if (pull === undefined) throw new GitHubFailed("missing", "no such pull request");
		const isCrossRepository = this.forks.includes(number);
		const pullRequest = { ...pull, id: `pull:${number}`, isCrossRepository };
		return { repository: { defaultBranchRef: { name: "main" }, pullRequest } };
	}

	#read({ number, label }: Write["variables"]) {
		const issue = this.issues.get(Number(number));
		return {
			repository: {
				label: this.labels.includes(String(label)) ? { id: `label:${label}` } : null,
				issue:
					issue === undefined
						? null
						: {
								id: `issue:${number}`,
								state: issue.open ? "OPEN" : "CLOSED",
								labels: { nodes: issue.labels.map((name) => ({ id: `label:${name}`, name })) },
								comments: { nodes: issue.comments },
							},
			},
		};
	}

	async #write(query: string, variables: Write["variables"], context: Context) {
		const name = /\b(\w+)\(input:/.exec(query)?.[1] ?? "";
		const write = { name, variables };
		await this.before(write, context);
		this.writes.push(write);
		if (name === "mergePullRequest") {
			const answer = this.#merge(variables);
			await this.answered(write, context);
			return answer;
		}
		const issue = this.issues.get(Number(String(variables.issue).replace("issue:", "")))!;
		const label = String(variables.label).replace("label:", "");
		if (name === "addComment") issue.comments.push({ body: String(variables.body), viewerDidAuthor: true });
		else if (name === "closeIssue") issue.open = false;
		else if (name === "addLabelsToLabelable") issue.labels = [...issue.labels, label];
		else if (name === "removeLabelsFromLabelable") issue.labels = issue.labels.filter((one) => one !== label);
		else throw new Error(`the fake GitHub knows no ${name}`);
		return {};
	}
}

const EPIC = (number: number) => ({
	number,
	title: `Epic ${number}`,
	url: `u${number}`,
	state: "OPEN",
	subIssuesSummary: { total: 9, completed: 0 },
});
