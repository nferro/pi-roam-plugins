// Which ignored files may go with a worktree without a word: build output and caches, which any build makes again. git deletes
// ignored files with a worktree and says nothing, and a repository also ignores what nobody can make again, such as secrets or
// lists of customers. So this list is short on purpose, and everything that is not on it keeps the worktree. Pure.

/** Folders, by their whole name. */
const FOLDERS: ReadonlySet<string> = new Set([
	"dist",
	"node_modules",
	".build",
	".tmp",
	"__pycache__",
	".mypy_cache",
	".pytest_cache",
	".ruff_cache",
]);

/** Folders that Xcode builds into, by its own name for them or by a build script's. */
const isXcodeBuild = (name: string) => name === "build" || name === "DerivedData" || name.startsWith("build-");

const isCacheFile = (name: string) => name === ".DS_Store" || name.endsWith(".pyc");

/**
 * Whether ignored entry `path`, as git names it (a folder ends in a slash), is known throwaway. Its own name counts, never one
 * of a folder above it, and a file is none only because it is called like a folder of the list. Letter case counts.
 */
export function isThrowaway(path: string): boolean {
	const isFolder = path.endsWith("/");
	const name = path.replace(/\/$/, "").split("/").at(-1) ?? "";
	return isFolder ? FOLDERS.has(name) || isXcodeBuild(name) || name.endsWith(".xcodeproj") : isCacheFile(name);
}

/** Repositories in a worktree, by path: a `folder` with a whole `.git` folder in it, a `bare` one, or anything `other`. */
export type Repositories = ReadonlyMap<string, "folder" | "bare" | "other">;

/** What Xcode writes beside its packages. */
export const PACKAGES_STATE = "workspace-state.json";

/**
 * Which of `repositories` are packages that Xcode downloaded, which it does again. It puts each in two places of `SourcePackages`,
 * in a build folder or in a project's folder in that: a checkout, and the bare repository that is from, called the same and eight
 * hex digits. Only both together count, as anything alone may be someone's. `ignored`: the folders git ignores as a whole, as it
 * names them. `states`: the folders with Xcode's own file in them.
 */
export function packageDownloads(
	repositories: Repositories,
	ignored: readonly string[],
	states: readonly string[],
): ReadonlySet<string> {
	const downloads = new Set<string>();
	for (const [path, kind] of repositories) {
		const [, packages, name] = /^(.+\/SourcePackages)\/checkouts\/([^/]+)$/s.exec(path) ?? [];
		if (packages === undefined || name === undefined || kind !== "folder") continue;
		if (!states.includes(packages) || !isInBuild(packages, ignored)) continue;
		const from = `${packages}/repositories/${name}-`;
		const [bare, ...more] = [...repositories.keys()].filter(
			(one) => one.startsWith(from) && /^[0-9a-f]{8}$/.test(one.slice(from.length)),
		);
		if (bare === undefined || more.length > 0 || repositories.get(bare) !== "bare") continue;
		downloads.add(path).add(bare);
	}
	return downloads;
}

/** Whether folder `packages` is right in a folder that Xcode builds into and git ignores, or one below that. */
function isInBuild(packages: string, ignored: readonly string[]): boolean {
	const parts = packages.split("/");
	return [1, 2].some((up) => {
		const build = parts.slice(0, -up);
		return isXcodeBuild(build.at(-1) ?? "") && ignored.includes(`${build.join("/")}/`);
	});
}
