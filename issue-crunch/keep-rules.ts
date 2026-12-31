// Whether what a run left on a machine may go, and why not. Pure, and the one place that says so: `remains-look.ts` asks git what
// is there, and nothing is deleted unless these rules find no reason against it. An answer that is missing or unexpected is a
// reason to keep.
import type { EpochMs } from "@earendil-works/pi-roam/v1";

/**
 * Why something stays on the machine.
 *
 * Of its pull request: `unmerged`: none was merged; `openPull`; `closed`: closed without a merge; `soon`: merged only minutes
 * ago; `otherPull`: it is from another branch.
 *
 * Of the people and the machine: `busy`: a session of it is at work; `queuer`, `setter`: that person may not use the machine;
 * `project`: the board lives in none; `machine`: it can't be reached; `noMachine`: the project has it no more; `clone`: the clone can't be used.
 *
 * Of the folder: `taken`: something else is there; `cut`: a git was cut short in it, or is at work; `halfMade`: git never
 * finished making it; `listed`: it is gone, but git
 * still lists it; `away`: so is the folder around it, as on a drive that isn't connected; `moved`: its worktree is elsewhere now; `gone`: it is gone, and its branch is still there; `locked`; `inner`:
 * another worktree lies inside; `repository`: another repository does, or something that may be one; `submodule`: it has one; `refs`,
 * `modules`: git keeps commits for this worktree alone, in refs or in repositories of submodules, which go with it;
 * `readOnly`: folders git could not empty; `tooMany`: more files than can be shown and checked; `unsure`: git said something nobody here expected.
 *
 * What would be lost: `commits`: the merged pull request, or GitHub, doesn't have them; `unknownCommits`: nobody can tell;
 * `changed`: files not committed; `hidden`: files marked so that git hides their changes; `ignored`: ignored files that are not
 * known throwaway; `special`: pipes, sockets and devices, which git never names. `branchUsed`: the branch is in use elsewhere, so it stays.
 *
 * Of a removal: `partly`: one was cut short, and files are missing; `broken`: one was cut short, and git no longer calls the folder
 * a worktree; `git`: git refused; `branch`: only the branch is left, as git could not delete it; `branchStays`:
 * its branch is left, as it isn't the board's to delete any more; `different`: it is not what the
 * person saw; `late`: the press waited too long.
 */
export const WHYS = [
	"unmerged",
	"openPull",
	"closed",
	"soon",
	"otherPull",
	"busy",
	"queuer",
	"setter",
	"project",
	"machine",
	"noMachine",
	"clone",
	"taken",
	"cut",
	"halfMade",
	"listed",
	"away",
	"moved",
	"gone",
	"locked",
	"inner",
	"repository",
	"submodule",
	"refs",
	"modules",
	"readOnly",
	"tooMany",
	"unsure",
	"commits",
	"unknownCommits",
	"changed",
	"hidden",
	"ignored",
	"special",
	"branchUsed",
	"partly",
	"broken",
	"git",
	"branch",
	"branchStays",
	"different",
	"late",
] as const;
export type WhyKind = (typeof WHYS)[number];

/** One reason. `count` things, the first of them by `names`, and what else there is to read: a path, commands, git's words. */
export type Why = {
	readonly kind: WhyKind;
	readonly count: number;
	readonly names: string[];
	readonly detail: string;
};

/** The reasons whose detail is more than a word for their line: commands to run, or what a program said. */
export const WITH_OUTPUT: ReadonlySet<WhyKind> = new Set([
	"machine",
	"clone",
	"cut",
	"halfMade",
	"listed",
	"readOnly",
	"unsure",
	"broken",
	"git",
	"branch",
]);

/** How many names of a list are shown. The count is always the whole one. */
const NAMES_SHOWN = 20;

export function because(kind: WhyKind, detail = "", names: readonly string[] = [], count = names.length): Why {
	return { kind, count, names: names.slice(0, NAMES_SHOWN).map(plain), detail };
}

/** `name` with what would hide or turn around a part of it made visible: it comes from a repository. */
function plain(name: string): string {
	return name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "\uFFFD");
}

/**
 * What GitHub said of a pull request that is not open any more. `head`: its last commit. `at`: when it was merged. `branch`: the
 * one it is from.
 */
export type PullOver = {
	readonly number: number;
	readonly merged: boolean;
	readonly head: string;
	readonly branch: string;
	readonly at: EpochMs;
};

/** How long a pull request must have been merged: whoever merged it may still be at it. */
export const MERGED_FOR_MS = 10 * 60_000;

/** A file that is not committed as it is, by git's two letters for that (`git status`'s short form). */
export type Change = { readonly code: string; readonly path: string };

/**
 * What a run's folder is, by git on its machine. `ours`: its own worktree, whole and on its branch, which is at `commit`;
 * `changed`, `hidden`, `ignored` and `special` are paths in it, `ignored` the files that are not known throwaway, one by one.
 * `stamps`: the length and time of each of those files; `staged`: what the index has of them, which may be other bytes yet. `tooMany`: how many there are, when that is more than anyone can go through
 * (0: it isn't). `inner`: the worktrees inside. `repositories`, `readOnly`: folders in it, each with a slash. `reopen`: the command
 * that opens those that are read-only.
 * `usedAt`: where else its branch is checked out. `gone`: nothing is there and git lists nothing there; `branchAt`: the commit of
 * the branch it left (`""`: none that is the run's).
 */
export type Folder =
	| {
			readonly kind: "ours";
			readonly commit: string;
			readonly changed: readonly Change[];
			readonly hidden: readonly string[];
			readonly ignored: readonly string[];
			readonly special: readonly string[];
			readonly stamps: readonly string[];
			readonly staged: readonly string[];
			readonly tooMany: number;
			readonly inner: readonly string[];
			readonly usedAt: readonly string[];
			readonly locked: boolean;
			readonly repositories: readonly string[];
			readonly submodules: readonly string[];
			readonly refs: readonly string[];
			readonly modules: readonly string[];
			readonly readOnly: readonly string[];
			readonly reopen: string;
	  }
	| { readonly kind: "gone"; readonly branchAt: string; readonly usedAt: readonly string[] }
	/** Whatever else keeps it from everyone. */
	| { readonly kind: "not"; readonly why: Why };

/** The commits of a branch that would be lost: how many, and the first by name; `unknown`: nobody can tell. */
export type Commits = { readonly count: number; readonly names: readonly string[] } | "unknown";

/** What keeps the folder from anyone, whatever they press. */
export function barsOf(folder: Folder): Why[] {
	if (folder.kind === "not") return [folder.why];
	// A worktree on its branch at another place is where a person moved it, for all anyone can tell.
	if (folder.kind === "gone") return folder.usedAt.length > 0 ? [because("moved", folder.usedAt[0])] : [];
	const { locked, inner, repositories, submodules, refs, modules, readOnly, reopen, tooMany } = folder;
	return [
		...(locked ? [because("locked")] : []),
		...(inner.length > 0 ? [because("inner", "", inner)] : []),
		...(repositories.length > 0 ? [because("repository", "", repositories)] : []),
		...(submodules.length > 0 ? [because("submodule", "", submodules)] : []),
		...(refs.length > 0 ? [because("refs", "", refs)] : []),
		...(modules.length > 0 ? [because("modules", "", modules)] : []),
		...(readOnly.length > 0 ? [because("readOnly", reopen, readOnly)] : []),
		...(tooMany > 0 ? [because("tooMany", "", [], tooMany)] : []),
	];
}

/** What would be lost with it. `beside`: the pull request that lacks `commits`; left out: they are not on GitHub. */
export function lossOf(folder: Folder, commits: Commits, beside = ""): Why[] {
	const lost = (kind: WhyKind, names: readonly string[]) => (names.length === 0 ? [] : [because(kind, "", names)]);
	const files =
		folder.kind === "ours"
			? [
					...lost(
						"changed",
						folder.changed.map(({ path }) => path),
					),
					...lost("hidden", folder.hidden),
					...lost("ignored", folder.ignored),
					...lost("special", folder.special),
					...lost("branchUsed", folder.usedAt),
				]
			: folder.kind === "gone" && folder.branchAt !== ""
				? [because("gone")]
				: [];
	if (commits === "unknown") return [because("unknownCommits"), ...files];
	return commits.count === 0 ? files : [because("commits", beside, commits.names, commits.count), ...files];
}

/** Why a run, of which `pull` is what GitHub said last (`null`: nothing that ends it), is not cleaned up by the board itself. */
export function pullWhy(
	{ pull, reported, branch }: { readonly pull: PullOver | null; readonly reported: number; readonly branch: string },
	now: number,
): Why[] {
	if (pull === null) return [reported === 0 ? because("unmerged") : because("openPull", String(reported))];
	if (!pull.merged) return [because("closed", String(pull.number))];
	if (pull.branch !== branch) return [because("otherPull", String(pull.number))];
	return now - pull.at < MERGED_FOR_MS ? [because("soon", String(pull.number))] : [];
}

/**
 * All that keeps a run's folder and branch from being removed by the board itself. Nothing: they may go. `pull`: `pullWhy`'s.
 * `commits`: those that the merged pull request `beside` doesn't have.
 */
export function whyKeep(pull: readonly Why[], folder: Folder, commits: Commits, beside: string): Why[] {
	return [...pull, ...barsOf(folder), ...lossOf(folder, commits, beside)];
}

/** Whether files that were committed are missing from `folder`, as a removal that was cut short leaves it. */
export function lacksFiles(folder: Folder): boolean {
	return folder.kind === "ours" && folder.changed.some(({ code }) => code[1] === "D");
}
