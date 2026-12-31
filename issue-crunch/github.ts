// GitHub, through the `gh` program and the login it holds on Pi's machine: reads a repository's issues, pull requests and
// epics (`lookAt`) and one pull request as it is now (`pullAt`), applies a verdict a person approved (`applyTo`) and merges a
// pull request (`mergeAt`), the only writes there are. Everything that knows GitHub's answers or its login is here: a GitHub
// App with a secret of its own replaces `ghProgram` alone.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Context } from "@earendil-works/pi-roam/v1";
import { type ChecksNow, type CommitNode, checksOf } from "./checks.ts";
import type { ApplyProblem, Epic, Head, Issue, Landed, Problem, Pull, Snapshot } from "./contract.ts";
import { hasEvidence } from "./evidence.ts";
import type { Candidate, MergeState } from "./merge-rules.ts";
import type { At } from "./reviews.ts";
import { type Effect, labelsToRemove } from "./verdicts.ts";

/** Asks GitHub's GraphQL API `query` with `variables`; answers its `data`, or rejects with a `GitHubFailed`. */
export type GitHub = (
	query: string,
	variables: Readonly<Record<string, string | number>>,
	context: Context,
) => Promise<unknown>;

/** A request to GitHub that failed, and why as the board says it. `said`: GitHub's own words for it (`""`: it gave none). */
export class GitHubFailed extends Error {
	readonly problem: Exclude<ApplyProblem, "none">;
	readonly said: string;

	constructor(problem: Exclude<ApplyProblem, "none">, text: string, said = "") {
		super(text);
		this.problem = problem;
		this.said = said;
	}
}

const TIMEOUT_MS = 45_000;
const MAX_BYTES = 16 * 1024 * 1024;

/** A page of issues is 100; a repository with more open issues than this many pages is read up to here. */
const PAGES_MAX = 10;

/** The open pull requests a look reads: those that changed last. */
const PULLS_MAX = 100;

const run = promisify(execFile);

/** GitHub through `gh`, as the login that is active there. */
export const ghProgram: GitHub = async (query, variables, context) => {
	const args = ["api", "graphql", "-f", `query=${query}`];
	for (const [name, value] of Object.entries(variables)) {
		// `-f` sends the text as it is. `-F` would read a file for a text starting with "@": it is for numbers alone.
		args.push(typeof value === "number" ? "-F" : "-f", `${name}=${value}`);
	}
	const { abortSignal } = context;
	try {
		const { stdout } = await run("gh", args, {
			env: {
				...process.env,
				// Homebrew's folder is not on a macOS service's PATH.
				PATH: `${process.env.PATH ?? "/usr/bin:/bin"}:/usr/local/bin:/opt/homebrew/bin`,
				GH_PROMPT_DISABLED: "1",
				NO_COLOR: "1",
			},
			cwd: "/",
			timeout: TIMEOUT_MS,
			maxBuffer: MAX_BYTES,
			windowsHide: true,
			...(abortSignal === undefined ? {} : { signal: abortSignal }),
		});
		return (JSON.parse(stdout) as { data: unknown }).data;
	} catch (error) {
		// The command's text holds the whole query: only what it came to goes on.
		const { code, stderr = "" } = error as { code?: unknown; stderr?: string };
		if (code === "ENOENT") throw new GitHubFailed("program", "gh is not installed");
		const problem = isDenied(stderr) ? "denied" : problemOf(stderr);
		throw new GitHubFailed(problem, `gh failed (${String(code ?? "stopped")})`, answerIn(stderr));
	}
};

/** What GitHub itself answered in `words`, gh's stderr: gh puts its own name before that, and before nothing else. */
export function answerIn(words: string): string {
	const said = words.split("\n").flatMap((line) => (line.startsWith("gh: ") ? line.slice(4).trim() : []));
	return said.join(" ").slice(0, 500);
}

/** What `gh` meant by `words`, its stderr. */
export function problemOf(words: string): Exclude<Problem, "none"> {
	if (/could not resolve to (a repository|an issue|a pullrequest)/i.test(words)) return "missing";
	if (/rate limit/i.test(words)) return "limited";
	if (/gh auth login|authentication|bad credentials|HTTP 401/i.test(words)) return "login";
	return "failed";
}

/** Whether `words`, gh's stderr, say that its login may not write there. */
export function isDenied(words: string): boolean {
	return (
		!/rate limit/i.test(words) && /correct permissions|not accessible by|must have .*(push|write|admin)/i.test(words)
	);
}

const ISSUES = `issues(first: 100, after: $after, states: OPEN, orderBy: { field: CREATED_AT, direction: DESC }) {
	pageInfo { hasNextPage endCursor }
	nodes {
		number title url
		labels(first: 30) { nodes { name } }
		parent { number title url state subIssuesSummary { total completed } }
		subIssuesSummary { total completed }
		issueDependenciesSummary { blockedBy }
	}
}`;

/** What a look and a second look at one pull request both read of it. */
const PULL = `number title url body isDraft baseRefName headRefName headRefOid mergeable mergeStateStatus
				labels(first: 20) { nodes { name } }
				closingIssuesReferences(first: 20) { nodes { number } }
				commits(last: 1) { nodes { commit {
					oid
					alone: statusCheckRollup { state }
					statusCheckRollup { contexts(first: 100) {
						pageInfo { hasNextPage }
						nodes {
							__typename
							... on CheckRun {
								name databaseId status conclusion
								checkSuite { app { slug } workflowRun { databaseId workflow { databaseId } } }
							}
							... on StatusContext { context state createdAt }
						}
					} }
					checkSuites(first: 50) {
						pageInfo { hasNextPage }
						nodes { status conclusion workflowRun { databaseId workflow { databaseId } } }
					}
				} } }`;

const FIRST_LOOK = `query($owner: String!, $name: String!, $after: String) {
	repository(owner: $owner, name: $name) {
		defaultBranchRef { name }
		${ISSUES}
		pullRequests(first: ${PULLS_MAX}, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
			nodes { ${PULL} }
		}
	}
}`;

const MORE_ISSUES = `query($owner: String!, $name: String!, $after: String) {
	repository(owner: $owner, name: $name) { ${ISSUES} }
}`;

/** The pull requests merged into another branch than the default one, the newest first. */
const SIDE_MERGES = `query($search: String!) {
	search(type: ISSUE, first: 100, query: $search) {
		nodes { ... on PullRequest { number title url body baseRefName mergedAt } }
	}
}`;

type Nodes<T> = { readonly nodes: readonly T[] };
type Summary = { readonly total: number; readonly completed: number };
type IssueNode = {
	readonly number: number;
	readonly title: string;
	readonly url: string;
	readonly labels: Nodes<{ readonly name: string }>;
	readonly parent:
		| null
		| (Pick<Epic, "number" | "title" | "url"> & { readonly state: string; readonly subIssuesSummary: Summary });
	readonly subIssuesSummary: Summary;
	readonly issueDependenciesSummary: { readonly blockedBy: number };
};
type IssuePage = Nodes<IssueNode> & {
	readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null };
};
type PullNode = {
	readonly number: number;
	readonly title: string;
	readonly url: string;
	readonly body: string;
	readonly isDraft: boolean;
	readonly baseRefName: string;
	readonly headRefName: string;
	readonly headRefOid: string;
	readonly mergeable: string;
	readonly mergeStateStatus: string;
	readonly labels: Nodes<{ readonly name: string }>;
	readonly closingIssuesReferences: Nodes<{ readonly number: number }>;
	readonly commits: Nodes<{ readonly commit: CommitNode }>;
};
type MergeNode = {
	readonly number: number;
	readonly title: string;
	readonly url: string;
	readonly body: string;
	readonly baseRefName: string;
	readonly mergedAt: string;
};
type FirstLook = {
	readonly repository: {
		readonly defaultBranchRef: null | { readonly name: string };
		readonly issues: IssuePage;
		readonly pullRequests: Nodes<PullNode>;
	};
};

/**
 * What one look found: the board's snapshot, and beside it the newest commit of each open pull request. `whole`: whether
 * those are all there are, so one that is missing is not open any more.
 */
export type Look = { readonly snapshot: Snapshot; readonly heads: readonly Head[]; readonly whole: boolean };

/** Looks at `repo` on GitHub: one request for most repositories, a second for work merged into other branches. */
export async function lookAt(repo: string, github: GitHub, context: Context): Promise<Look> {
	const [owner = "", name = ""] = repo.split("/");
	const first = (await github(FIRST_LOOK, { owner, name }, context)) as FirstLook;
	const { defaultBranchRef, issues: firstPage, pullRequests } = first.repository;
	const nodes = [...firstPage.nodes];
	let page = firstPage.pageInfo;
	for (let read = 1; page.hasNextPage && page.endCursor !== null && read < PAGES_MAX; read += 1) {
		const more = (await github(MORE_ISSUES, { owner, name, after: page.endCursor }, context)) as FirstLook;
		nodes.push(...more.repository.issues.nodes);
		page = more.repository.issues.pageInfo;
	}
	const defaultBranch = defaultBranchRef?.name ?? "main";
	const snapshot = {
		repo,
		defaultBranch,
		issues: nodes.map(issueOf),
		pulls: pullRequests.nodes.map(pullOf),
		epics: epicsOf(nodes),
		landed: await landedOf(repo, defaultBranch, new Set(nodes.map(({ number }) => number)), github, context),
	};
	const heads = pullRequests.nodes.map((pull) => {
		const { skipped, unclear } = checksNow(pull);
		return { pull: pull.number, head: pull.headRefOid, merge: mergeStateOf(pull), skipped: [...skipped], unclear };
	});
	return { snapshot, heads, whole: heads.length < PULLS_MAX };
}

function issueOf(node: IssueNode): Issue {
	const { number, title, url, labels, parent, issueDependenciesSummary } = node;
	const issue = {
		number,
		title,
		url,
		labels: labels.nodes.map((label) => label.name),
		blockedBy: issueDependenciesSummary.blockedBy,
	};
	return parent === null ? issue : { ...issue, parent: parent.number };
}

/** The issues of `nodes` that have sub-issues, and the parents of the others: a closed epic may still have open ones. */
function epicsOf(nodes: readonly IssueNode[]): Epic[] {
	const epics = new Map<number, Epic>();
	const add = (one: Pick<Epic, "number" | "title" | "url">, open: boolean, { total, completed }: Summary) =>
		epics.set(one.number, { number: one.number, title: one.title, url: one.url, open, total, closed: completed });
	for (const node of nodes) {
		if (node.parent !== null) add(node.parent, node.parent.state === "OPEN", node.parent.subIssuesSummary);
		if (node.subIssuesSummary.total > 0) add(node, true, node.subIssuesSummary);
	}
	return [...epics.values()].sort((a, b) => b.number - a.number);
}

const MERGE_STATE: Readonly<Record<string, MergeState>> = {
	CLEAN: "clean",
	HAS_HOOKS: "hooks",
	UNSTABLE: "unstable",
	BEHIND: "behind",
	BLOCKED: "blocked",
	DIRTY: "dirty",
	UNKNOWN: "unknown",
};

/** A state GitHub may add later counts as blocked: nothing is merged on a word nobody here knows. */
function mergeStateOf({ mergeable, mergeStateStatus }: Pick<PullNode, "mergeable" | "mergeStateStatus">): MergeState {
	return mergeable === "UNKNOWN" ? "unknown" : (MERGE_STATE[mergeStateStatus] ?? "blocked");
}

function pullOf(node: PullNode): Pull {
	const { number, title, url, isDraft, baseRefName, headRefName, mergeable, labels } = node;
	return {
		number,
		title,
		url,
		draft: isDraft,
		held: heldBack([title, headRefName, ...labels.nodes.map((label) => label.name)]),
		base: baseRefName,
		conflict: mergeable === "CONFLICTING",
		checks: checksNow(node).checks,
		issues: closing(node),
	};
}

function checksNow({ commits, headRefOid }: Pick<PullNode, "commits" | "headRefOid">): ChecksNow {
	return checksOf(commits.nodes[0]?.commit, headRefOid);
}

/** The issues a pull request closes, by GitHub's own list and by its words. */
function closing({
	title,
	body,
	closingIssuesReferences,
}: Pick<PullNode, "title" | "body" | "closingIssuesReferences">): number[] {
	return [...new Set([...closingIssuesReferences.nodes.map((one) => one.number), ...closedBy(title, body)])];
}

/** Whether a pull request's words (its title, branch and labels) say to hold it: "(hold)", `site/1.13-hold`, `no-merge`. */
function heldBack(words: readonly string[]): boolean {
	return words.some((text) => /\bhold\b|\bno-merge\b|\bdo not merge\b/i.test(text));
}

/**
 * The issues a pull request says it closes: "Closes #1" in its body, "(#1)" in its title. GitHub lists only those of a
 * pull request against the default branch, so one against an epic's branch is read here.
 */
export function closedBy(title: string, body: string): number[] {
	const found = [
		...body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)\b/gi),
		...title.matchAll(/\(#(\d+)\)/g),
	];
	return [...new Set(found.map(([, number]) => Number(number)))];
}

const READ_PULL = `query($owner: String!, $name: String!, $number: Int!) {
	repository(owner: $owner, name: $name) {
		defaultBranchRef { name }
		pullRequest(number: $number) {
			id state mergedAt isCrossRepository
			${PULL}
		}
	}
}`;

type PullRead = {
	readonly repository: {
		readonly defaultBranchRef: null | { readonly name: string };
		readonly pullRequest:
			| null
			| (PullNode & {
					readonly id: string;
					readonly state: string;
					readonly mergedAt: string | null;
					readonly isCrossRepository: boolean;
			  });
	};
};

/**
 * A pull request as GitHub has it now. `id`: GitHub's own. `head`: its newest commit. `branch`: the branch that is on, `""`
 * for one of another repository (a fork). `mergedAt`: when it was merged (epoch milliseconds; 0: it isn't, or nobody knows).
 * `evidence`: whether its text has a part that shows that it works. `defaultBranch`: the repository's.
 */
export type PullNow = Candidate & {
	readonly id: string;
	readonly merged: boolean;
	readonly mergedAt: number;
	readonly branch: string;
	readonly issues: readonly number[];
	readonly evidence: boolean;
	readonly defaultBranch: string;
};

/** Pull request `number` of `repo`; `undefined`: there is none. */
export async function pullAt(
	{ repo, number }: { readonly repo: string; readonly number: number },
	github: GitHub,
	context: Context,
): Promise<PullNow | undefined> {
	const [owner = "", name = ""] = repo.split("/");
	let read: PullRead["repository"];
	try {
		read = ((await github(READ_PULL, { owner, name, number }, context)) as PullRead).repository;
	} catch (error) {
		if (error instanceof GitHubFailed && error.problem === "missing") return undefined;
		throw error;
	}
	const { pullRequest: pull, defaultBranchRef } = read;
	if (pull === null) return undefined;
	const { draft, held, base, conflict, checks, issues } = pullOf(pull);
	return {
		id: pull.id,
		open: pull.state === "OPEN",
		merged: pull.state === "MERGED",
		mergedAt: Date.parse(pull.mergedAt ?? "") || 0,
		draft,
		held,
		base,
		conflict,
		checks,
		issues,
		evidence: hasEvidence(pull.body),
		head: pull.headRefOid,
		merge: mergeStateOf(pull),
		skipped: checksNow(pull).skipped,
		unclear: checksNow(pull).unclear,
		branch: pull.isCrossRepository ? "" : pull.headRefName,
		defaultBranch: defaultBranchRef?.name ?? "main",
	};
}

const MERGE_PULL = `mutation($pull: ID!, $head: GitObjectID!) {
	mergePullRequest(input: { pullRequestId: $pull, expectedHeadOid: $head, mergeMethod: MERGE }) {
		pullRequest { state }
	}
}`;

/**
 * Asks GitHub to merge pull request `id` with a merge commit, while it is at commit `head`; answers whether GitHub says it
 * did. It rejects when GitHub refused, and also when no answer came, which says nothing about the merge.
 */
export async function mergeAt(
	{ id, head }: Pick<At, "head"> & { readonly id: string },
	github: GitHub,
	context: Context,
): Promise<boolean> {
	const answer = (await github(MERGE_PULL, { pull: id, head }, context)) as {
		readonly mergePullRequest?: { readonly pullRequest?: { readonly state?: string } | null } | null;
	};
	return answer.mergePullRequest?.pullRequest?.state === "MERGED";
}

/** Which of the open issues `open` have their work merged into another branch than `defaultBranch`. */
async function landedOf(
	repo: string,
	defaultBranch: string,
	open: ReadonlySet<number>,
	github: GitHub,
	context: Context,
): Promise<Landed[]> {
	const search = `repo:${repo} is:pr is:merged -base:${defaultBranch} sort:updated-desc`;
	const { search: merges } = (await github(SIDE_MERGES, { search }, context)) as { search: Nodes<MergeNode> };
	const landed = new Map<number, Landed & { readonly at: string }>();
	for (const { number, title, url, body, baseRefName, mergedAt } of merges.nodes) {
		for (const issue of closedBy(title, body)) {
			if (!open.has(issue) || (landed.get(issue)?.at ?? "") > mergedAt) continue;
			landed.set(issue, { issue, pull: number, url, branch: baseRefName, inDefault: false, at: mergedAt });
		}
	}
	const mergedAt = await branchMerges(
		repo,
		defaultBranch,
		new Set([...landed.values()].map((one) => one.branch)),
		github,
		context,
	);
	return [...landed.values()].map(({ at, ...one }) => ({ ...one, inDefault: (mergedAt.get(one.branch) ?? "") >= at }));
}

/** When each of `branches` was last merged into `defaultBranch`; those never merged are left out. */
async function branchMerges(
	repo: string,
	defaultBranch: string,
	branches: ReadonlySet<string>,
	github: GitHub,
	context: Context,
): Promise<ReadonlyMap<string, string>> {
	if (branches.size === 0) return new Map();
	const [owner = "", name = ""] = repo.split("/");
	const names = [...branches];
	// A branch's name goes in as a variable, never into the query's text.
	const query = `query($owner: String!, $name: String!, $base: String!, ${names.map((_, at) => `$b${at}: String!`).join(", ")}) {
	repository(owner: $owner, name: $name) {
		${names.map((_, at) => `b${at}: pullRequests(states: MERGED, baseRefName: $base, headRefName: $b${at}, last: 1) { nodes { mergedAt } }`).join("\n\t\t")}
	}
}`;
	const variables = Object.fromEntries(names.map((branch, at) => [`b${at}`, branch]));
	const { repository } = (await github(query, { owner, name, base: defaultBranch, ...variables }, context)) as {
		repository: Record<string, Nodes<{ readonly mergedAt: string }>>;
	};
	const merged = names.flatMap((branch, at) => {
		const last = repository[`b${at}`]?.nodes[0]?.mergedAt;
		return last === undefined ? [] : [[branch, last] as const];
	});
	return new Map(merged);
}

const READ_ISSUE = `query($owner: String!, $name: String!, $number: Int!, $label: String!) {
	repository(owner: $owner, name: $name) {
		label(name: $label) { id }
		issue(number: $number) {
			id state
			labels(first: 100) { nodes { id name } }
			comments(last: 50) { nodes { body viewerDidAuthor } }
		}
	}
}`;

const ADD_COMMENT = `mutation($issue: ID!, $body: String!) {
	addComment(input: { subjectId: $issue, body: $body }) { clientMutationId }
}`;

const CLOSE_ISSUE = `mutation($issue: ID!, $reason: IssueClosedStateReason!) {
	closeIssue(input: { issueId: $issue, stateReason: $reason }) { clientMutationId }
}`;

const ADD_LABEL = `mutation($issue: ID!, $label: ID!) {
	addLabelsToLabelable(input: { labelableId: $issue, labelIds: [$label] }) { clientMutationId }
}`;

const REMOVE_LABEL = `mutation($issue: ID!, $label: ID!) {
	removeLabelsFromLabelable(input: { labelableId: $issue, labelIds: [$label] }) { clientMutationId }
}`;

type IssueNow = {
	readonly repository: {
		readonly label: null | { readonly id: string };
		readonly issue: null | {
			readonly id: string;
			readonly state: string;
			readonly labels: Nodes<{ readonly id: string; readonly name: string }>;
			readonly comments: Nodes<{ readonly body: string; readonly viewerDidAuthor: boolean }>;
		};
	};
};

/**
 * Applies `effect` to issue `number` of `repo`: closes it with `comment`, or gives it its label and takes the other triage
 * labels off. It looks first and does only what is missing, so doing it again after a failure or a restart posts nothing
 * twice. An issue that is closed already is left alone.
 */
export async function applyTo(
	{ repo, number }: { readonly repo: string; readonly number: number },
	effect: Extract<Effect, { readonly kind: "close" | "label" }>,
	comment: string,
	github: GitHub,
	context: Context,
): Promise<void> {
	const [owner = "", name = ""] = repo.split("/");
	const wanted = effect.kind === "label" ? effect.label : "";
	const { repository } = (await github(READ_ISSUE, { owner, name, number, label: wanted }, context)) as IssueNow;
	const { issue: now, label } = repository;
	if (now === null) throw new GitHubFailed("missing", `no issue #${number} in ${repo}`);
	if (now.state !== "OPEN") return;
	const issue = now.id;
	if (effect.kind === "close") {
		// GitHub trims a comment's end and may send its line ends back as CRLF.
		const said = (text: string) => text.replaceAll("\r\n", "\n").trim();
		const posted = now.comments.nodes.some((one) => one.viewerDidAuthor && said(one.body) === said(comment));
		if (!posted) await github(ADD_COMMENT, { issue, body: comment }, context);
		await github(CLOSE_ISSUE, { issue, reason: effect.reason }, context);
		return;
	}
	if (label === null) throw new GitHubFailed("label", `${repo} has no label ${wanted}`);
	const carried = now.labels.nodes;
	if (!carried.some((one) => one.name === wanted)) await github(ADD_LABEL, { issue, label: label.id }, context);
	const others = labelsToRemove(
		carried.map((one) => one.name),
		effect.label,
	);
	for (const one of carried) {
		if (others.includes(one.name)) await github(REMOVE_LABEL, { issue, label: one.id }, context);
	}
}
