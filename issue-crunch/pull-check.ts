// Whether a pull request an agent reports is the one its run was to open. Pure.
import { EVIDENCE_LACKS } from "./evidence.ts";
import type { PullNow } from "./github.ts";

/**
 * What is wrong with `pull` as the outcome of issue `issue`, built on `branch` for `base`, in words for the agent that
 * reported it. None of GitHub's text is in them.
 */
export function pullProblems(
	pull: Pick<PullNow, "open" | "branch" | "base" | "issues" | "evidence"> | undefined,
	{ issue, base, branch }: { readonly issue: number; readonly base: string; readonly branch: string },
): string[] {
	if (pull === undefined) return ["GitHub knows no such pull request"];
	return [
		pull.open ? undefined : "it is not open",
		pull.branch === branch ? undefined : `it is not from the branch \`${branch}\``,
		pull.base === base ? undefined : `it does not go into \`${base}\``,
		pull.issues.includes(issue)
			? undefined
			: `it does not close the issue: its text needs a line \`Fixes #${issue}\``,
		pull.evidence ? undefined : EVIDENCE_LACKS,
	].filter((one) => one !== undefined);
}
