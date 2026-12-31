// The freeze: while a release is cut, nothing merges into the default branch. Pure, and the one place that says which pull
// requests it holds back: the page and the agents' tool show it, and whatever merges on the server has to ask it too.

/** Whether a freeze holds back a pull request into `base`: only one into the default branch itself, not an epic's. */
export function isFrozen(base: string, defaultBranch: string, frozen: boolean): boolean {
	return frozen && base === defaultBranch;
}
