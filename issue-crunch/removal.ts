// The only two commands of this plugin that delete something on a machine. Both take the stored run's own folder and branch, and
// nothing else: whoever calls them has asked git right before that these are the run's, and what is in them (`remains-look.ts`).
import type { Gits } from "./git.ts";
import type { Ran } from "./machine.ts";
import { HIDES_NOTHING, type Left } from "./remains-look.ts";

/** What a run's folder and branch are called, whatever is stored of it: `branchOf`'s and `worktreeOf`'s names. */
export function isNamedByRun({ worktree, branch }: Pick<Left, "worktree" | "branch">, issue: number): boolean {
	const parts = worktree.split("/");
	const isPath = parts.length > 2 && parts[0] === "" && !parts.includes("..") && !parts.includes(".");
	return isPath && parts.at(-1) === String(issue) && new RegExp(`^crunch/${issue}(-[a-z0-9-]+)?$`).test(branch);
}

/**
 * Has git remove the worktree of `left`. Without `force` git itself refuses when a file is changed or untracked, and it is told to
 * look at all of them, whatever the clone is set to: that covers the moment since the last look.
 */
export function removeWorktree({ long }: Gits, { repository, worktree }: Left, force: boolean): Promise<Ran> {
	const all = ["-c", "status.showUntrackedFiles=all", "-c", "core.hooksPath=/dev/null"];
	return long([...HIDES_NOTHING, ...all, "worktree", "remove", ...(force ? ["--force"] : []), worktree], repository);
}

/** Has git delete the branch of `left`, which it refuses while that is checked out anywhere. */
export function deleteBranch({ slow }: Gits, { repository, branch }: Left): Promise<Ran> {
	return slow(["-c", "core.hooksPath=/dev/null", "branch", "-D", branch], repository);
}
