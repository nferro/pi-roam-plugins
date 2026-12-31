// A real repository in a temporary folder: a bare one that stands for GitHub, and the clone that worktrees come from.
import { execFileSync } from "node:child_process";
import {
	lstatSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Clone = {
	/** The whole folder, the clone in it, and where worktrees go. */
	readonly folder: string;
	readonly repository: string;
	readonly worktrees: string;
	/** Runs git in the clone (or `cwd`); answers what it said. */
	git(args: readonly string[], cwd?: string): string;
	/** Puts a commit with `file` on `branch` of the bare repository, which starts from its `main`; the clone doesn't know of it. */
	commitTo(branch: string, file: string, content?: string): void;
	/** Has the bare repository keep `branch` as pull request `number`, as GitHub does; answers its newest commit. */
	pull(number: number, branch: string): string;
	/** Every file below `path` with its bytes, each link with where it leads; `.git` folders left out, as a fetch writes there. */
	bytes(path: string): Readonly<Record<string, string>>;
	remove(): void;
};

/** Git with an identity of its own, reading no one's configuration. */
const ENV = {
	...process.env,
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_AUTHOR_NAME: "Test",
	GIT_AUTHOR_EMAIL: "test@example.com",
	GIT_COMMITTER_NAME: "Test",
	GIT_COMMITTER_EMAIL: "test@example.com",
};

/** `name`: what the folder with all of it is called, for a path of a kind. */
export function clone(name = ""): Clone {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), `issue-crunch-git-${name}`)));
	const repository = join(folder, "app");
	const git = (args: readonly string[], cwd = repository) =>
		execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	git(["init", "-q", "--bare", "-b", "main", "origin.git"], folder);
	git(["clone", "-q", "origin.git", "author"], folder);
	const author = join(folder, "author");
	const commit = (file: string, content = `${file}\n`) => {
		writeFileSync(join(author, file), content);
		git(["add", "."], author);
		git(["commit", "-q", "-m", file], author);
	};
	git(["checkout", "-q", "-B", "main"], author);
	commit("README.md");
	git(["push", "-q", "origin", "main"], author);
	git(["clone", "-q", "origin.git", "app"], folder);
	return {
		folder,
		repository,
		worktrees: join(folder, "wt"),
		git,
		commitTo: (branch, file, content) => {
			if (branch !== "main") git(["checkout", "-q", "-B", branch, "main"], author);
			commit(file, content);
			git(["push", "-q", "origin", branch], author);
			git(["checkout", "-q", "main"], author);
		},
		pull: (number, branch) => {
			const bare = join(folder, "origin.git");
			git(["update-ref", `refs/pull/${number}/head`, `refs/heads/${branch}`], bare);
			return git(["rev-parse", `refs/heads/${branch}`], bare);
		},
		bytes: (path) => {
			const found: Record<string, string> = {};
			const read = (at: string) => {
				const info = lstatSync(at);
				if (info.isSymbolicLink()) found[at] = `to ${readlinkSync(at)}`;
				else if (info.isFile()) found[at] = readFileSync(at, "base64");
				else if (!info.isDirectory()) found[at] = "neither a file, a folder nor a link";
				else if (at === path || !at.endsWith("/.git")) for (const name of readdirSync(at)) read(join(at, name));
			};
			read(path);
			return found;
		},
		remove: () => {
			// A test may have closed one of its folders.
			execFileSync("chmod", ["-R", "u+rwX", folder]);
			rmSync(folder, { recursive: true, force: true });
		},
	};
}
