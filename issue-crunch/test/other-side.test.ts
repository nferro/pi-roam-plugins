// The look from its other side: every file that is in a worktree, by `find`, without what git tracks and is byte for byte as it was
// committed, and without what is known throwaway. What is left would be lost, and has to be just what a look reports, whatever
// odd thing is in there. What counts as throwaway is written out here once more, so that both have to be wrong for a mistake.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	appendFileSync,
	chmodSync,
	linkSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readlinkSync,
	renameSync,
	rmSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { gitWith } from "../git.ts";
import { commandsFor, type Site } from "../machine.ts";
import { folderOf } from "../remains-look.ts";
import { Turns } from "../turns.ts";
import { cloneAt } from "../whose.ts";
import { CleanStage } from "./clean-stage.ts";
import { FakeMachines } from "./fake-machines.ts";

const BRANCH = "crunch/1-a";
const ann = ids.person("ann");

let s: CleanStage;
let worktree: string;
beforeEach(() => {
	// Its clone and its helpers alone: no server runs.
	s = new CleanStage();
	worktree = join(s.on.worktrees, "1");
	const put = (file: string, words: string) => {
		mkdirSync(dirname(join(s.on.repository, file)), { recursive: true });
		writeFileSync(join(s.on.repository, file), words);
	};
	put(".gitignore", "secret/\nbuild/\nbuild-*/\n.tmp/\n*.log\n*.pyc\n.DS_Store\nlogs/*\nlink-*\n*.xcodeproj/\n");
	put(".gitattributes", "*.env filter=strip\n*.big filter=lfs\n");
	put("src/a.ts", "a\n");
	put("src/b.ts", "b\n");
	put("docs/Guide.md", "guide\n");
	put("app.env", "key=\n");
	put("movie.big", "pointer\n");
	put("tool.sh", "echo\n");
	symlinkSync("src/a.ts", join(s.on.repository, "current"));
	const git = (...args: string[]) => s.on.git(args);
	git("config", "filter.strip.clean", "sed s/secret.*//");
	git("config", "filter.lfs.clean", "cat");
	git("add", ".");
	git("commit", "-q", "-m", "all of it");
	git("worktree", "add", "-q", "-b", BRANCH, worktree);
});
afterEach(() => s.on.remove());

const git = (...args: string[]) => s.on.git(args, worktree);
const at = (path: string) => join(worktree, path);
const put = (path: string, words = "nowhere else\n") => {
	mkdirSync(dirname(at(path)), { recursive: true });
	writeFileSync(at(path), words);
};

/** Every path below `folder` that is no folder itself, as `find` has them. */
function filesBelow(folder: string): string[] {
	const said = execFileSync("find", [".", "!", "-type", "d", "-print0"], { cwd: folder, encoding: "utf8" });
	return said
		.split("\0")
		.filter((path) => path !== "")
		.map((path) => path.slice(2));
}

/** The paths that git tracks and that are in the worktree just as they were committed. */
function unchanged(): Set<string> {
	const same = new Set<string>();
	const tracked = new Set(git("ls-files", "-z").split("\0"));
	for (const line of git("ls-tree", "-r", "-z", "HEAD").split("\0")) {
		const [, mode, oid, path] = /^(\d+) \S+ (\S+)\t(.+)$/s.exec(line) ?? [];
		if (path === undefined || mode === "160000" || !tracked.has(path)) continue;
		const info = lstatSync(at(path), { throwIfNoEntry: false });
		if (info === undefined || !(info.isFile() || info.isSymbolicLink())) continue;
		const now = info.isSymbolicLink() ? "120000" : info.mode & 0o100 ? "100755" : "100644";
		const bytes = info.isSymbolicLink() ? Buffer.from(readlinkSync(at(path))) : readFileSync(at(path));
		const hash = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
		if (now === mode && hash === oid) same.add(path);
	}
	return same;
}

const isIgnored = (path: string): boolean => {
	const ran = spawnSync("git", ["check-ignore", "-q", "--stdin", "-z"], { cwd: worktree, input: `${path}\0` });
	// A file in the folder of a submodule is not one that git says anything of.
	assert.ok(ran.status === 0 || ran.status === 1 || /is in submodule/.test(String(ran.stderr)), String(ran.stderr));
	return ran.status === 0;
};

/** Whether `path` may go by the names alone: in an ignored folder of build output, a cache file, or an ignored link. */
function isKnown(path: string, tracked: readonly string[]): boolean {
	const parts = path.split("/");
	for (let end = 1; end < parts.length; end += 1) {
		const folder = parts.slice(0, end).join("/");
		if (tracked.some((one) => one.startsWith(`${folder}/`)) || !isIgnored(folder)) continue;
		// The first folder that is ignored is the entry that counts.
		return /^(build|build-.*|DerivedData|dist|node_modules|\.build|\.tmp|__pycache__|.*\.xcodeproj)$/.test(
			parts[end - 1]!,
		);
	}
	const name = parts.at(-1)!;
	return isIgnored(path) && (name === ".DS_Store" || name.endsWith(".pyc") || lstatSync(at(path)).isSymbolicLink());
}

/** What a look reports: paths one by one, and the folders it bars as a whole. */
async function reported() {
	const machines = new FakeMachines();
	const commands = commandsFor(machines, {} as Site, { queuer: ann, setter: ann });
	const gits = gitWith(commands, context, context);
	const clone = await cloneAt(gits.git, s.on.repository);
	assert.ok("common" in clone);
	const left = { machine: "mac" as MachineId, repository: s.on.repository, worktree, branch: BRANCH, worked: true };
	const folder = await folderOf({ commands, gits, clone, fetches: new Turns(), pauseMs: 1 }, left, context);
	assert.equal(folder.kind, "ours", JSON.stringify(folder));
	if (folder.kind !== "ours") throw new Error();
	const changed = folder.changed.filter(({ code }) => !code.includes("D")).map(({ path }) => path);
	return {
		files: [...changed, ...folder.hidden, ...folder.ignored, ...folder.special],
		roots: [...folder.repositories, ...folder.submodules.map((path) => `${path}/`)],
		readOnly: folder.readOnly,
		tooMany: folder.tooMany,
	};
}

/** Each arranges something odd, and answers what the look must name at least (none: nothing would be lost). */
const ODD: Readonly<Record<string, () => string[]>> = {
	nothing: () => [],
	"build output": () => {
		for (const path of ["build/a.o", "app/build-int/x/y.o", ".tmp/gate.txt", "A.xcodeproj/p", "a.pyc", ".DS_Store"])
			put(path);
		return [];
	},
	"an ignored link": () => {
		symlinkSync(s.on.repository, at("link-clone"));
		return [];
	},
	"a changed, a new and a staged file": () => {
		appendFileSync(at("src/a.ts"), "x");
		put("new/deep/er.txt");
		put("staged.txt");
		git("add", "staged.txt");
		return ["src/a.ts", "new/deep/er.txt", "staged.txt"];
	},
	"names with everything in them": () => {
		const names = [
			"a b",
			" lead",
			"tail ",
			"-rf",
			"--",
			"new\nline",
			"quote'\"",
			"$(id)",
			"*",
			"ü",
			"\u202egnp",
			"a\tb",
			"\\",
		];
		for (const name of names) {
			put(`odd/${name}`);
			put(`secret/${name}`);
		}
		put("-x/-y");
		put("secret-/z");
		return names.flatMap((name) => [`odd/${name}`, `secret/${name}`]);
	},
	"ignored folders whose own names are odd": () => {
		appendFileSync(at(".gitignore"), "[*]/\n-odd/\n");
		put("*/a");
		put("-odd/b");
		put("src/c");
		return ["*/a", "-odd/b", ".gitignore", "src/c"];
	},
	"files in an ignored folder, and what looks like build output in it": () => {
		put("secret/key");
		put("secret/build/a.o");
		put("secret/deep/x.pyc");
		symlinkSync("key", at("secret/link"));
		return ["secret/key", "secret/build/a.o", "secret/deep/x.pyc", "secret/link"];
	},
	"an ignored file and one in a folder whose files are ignored": () => {
		put("x.log");
		put("logs/a");
		put("logs/more/b");
		return ["x.log", "logs/a", "logs/more/b"];
	},
	"files called like folders of build output": () => {
		appendFileSync(at(".gitignore"), "dist\n");
		put("dist");
		return ["dist", ".gitignore"];
	},
	"a tracked file in a folder of build output": () => {
		put("build/kept.txt");
		git("add", "-f", "build/kept.txt");
		git("commit", "-q", "-m", "kept");
		put("build/new.txt");
		return ["build/new.txt"];
	},
	"empty folders, also ignored ones": () => {
		for (const path of ["empty", "secret/empty", "build/empty"]) mkdirSync(at(path), { recursive: true });
		return [];
	},
	"a file in place of a link, a link in place of a file, a folder in place of a file": () => {
		rmSync(at("current"));
		put("current");
		rmSync(at("src/a.ts"));
		symlinkSync("b.ts", at("src/a.ts"));
		rmSync(at("tool.sh"));
		put("tool.sh/inside");
		return ["current", "src/a.ts", "tool.sh/inside"];
	},
	"a file that was made executable": () => {
		s.on.git(["config", "core.fileMode", "false"]);
		chmodSync(at("tool.sh"), 0o755);
		return ["tool.sh"];
	},
	"a file with other bytes of the same length, and its old time": () => {
		const { atime, mtime } = lstatSync(at("src/a.ts"));
		put("src/a.ts", "z\n");
		utimesSync(at("src/a.ts"), atime, mtime);
		return ["src/a.ts"];
	},
	"changes git was told not to see": () => {
		git("update-index", "--assume-unchanged", "src/a.ts");
		git("update-index", "--skip-worktree", "src/b.ts");
		appendFileSync(at("src/a.ts"), "x");
		appendFileSync(at("src/b.ts"), "x");
		return ["src/a.ts", "src/b.ts"];
	},
	"what a filter takes out before git looks": () => {
		put("app.env", "key=secret-1\n");
		git("add", "app.env");
		assert.equal(git("status", "--porcelain"), "", "git finds nothing");
		return ["app.env"];
	},
	"a change to a file that git keeps elsewhere by its content": () => {
		appendFileSync(at("movie.big"), "x");
		return ["movie.big"];
	},
	"a second file that differs in letter case alone": () => {
		s.on.git(["config", "core.ignoreCase", "true"]);
		put("docs/guide.md");
		put("SRC/a.ts");
		return ["docs/guide.md", "SRC/a.ts"];
	},
	"a file that the clone alone ignores": () => {
		appendFileSync(join(s.on.repository, ".git", "info", "exclude"), "private.txt\n");
		put("private.txt");
		return ["private.txt"];
	},
	"a clone that shows nothing untracked": () => {
		s.on.git(["config", "status.showUntrackedFiles", "no"]);
		put("lonely.txt");
		return ["lonely.txt"];
	},
	"a hard link to a tracked file": () => {
		linkSync(at("src/a.ts"), at("src/c.ts"));
		return ["src/c.ts"];
	},
	"a pipe": () => {
		execFileSync("mkfifo", [at("src/queue"), at("secret.log")]);
		mkdirSync(at(".tmp"), { recursive: true });
		execFileSync("mkfifo", [at(".tmp/queue")]);
		return ["src/queue", "secret.log"];
	},
	"a merge that stopped at a conflict": () => {
		git("checkout", "-q", "-b", "theirs");
		put("src/a.ts", "theirs\n");
		git("commit", "-q", "-am", "theirs");
		git("checkout", "-q", BRANCH);
		put("src/a.ts", "ours\n");
		git("commit", "-q", "-am", "ours");
		assert.throws(() => git("merge", "-q", "theirs"));
		return ["src/a.ts"];
	},
	"a file that is only meant to be added": () => {
		put("later.txt");
		git("add", "-N", "later.txt");
		return ["later.txt"];
	},
	"a file taken out of git but left there": () => {
		git("rm", "-q", "--cached", "src/a.ts");
		return ["src/a.ts"];
	},
	"a renamed file": () => {
		git("mv", "src/a.ts", "src/moved.ts");
		return ["src/moved.ts"];
	},
	"a repository beside tracked files": () => {
		s.repo(at("src"));
		return ["src/"];
	},
	"repositories where nobody looks": () => {
		s.repo(at(".tmp/other"));
		s.repo(at("build/bare.git"), "--bare");
		s.repo(at("secret/mine"));
		s.repo(at("untracked/theirs"));
		return [".tmp/other/", "build/bare.git/", "secret/mine/", "untracked/theirs/"];
	},
	"a repository whose own folder is elsewhere": () => {
		s.repo(at(".tmp/split"), "--separate-git-dir", at(".tmp/store"));
		return [".tmp/split/", ".tmp/store/"];
	},
	"a .git that is no repository": () => {
		mkdirSync(at("odd/.git"), { recursive: true });
		put("odd/.git/notes.txt");
		put("odd/a.txt");
		return ["odd/"];
	},
	"a repository of another program": () => {
		put(".tmp/work/.hg/store");
		put(".tmp/more/.jj/store");
		return [".tmp/work/", ".tmp/more/"];
	},
	"packages Xcode downloaded, and one a person put beside them": () => {
		s.download(at("app/build-int"), "kit");
		s.repo(at("app/build-int/SourcePackages/mine"));
		s.repo(at("app/build-int/SourcePackages/checkouts/kit/Sub"));
		return ["app/build-int/SourcePackages/mine/", "app/build-int/SourcePackages/checkouts/kit/Sub/"];
	},
	"a submodule that is not checked out, with files in its folder": () => {
		git("update-index", "--add", "--cacheinfo", `160000,${git("rev-parse", "HEAD")},lib`);
		git("commit", "-q", "-m", "lib");
		put("lib/notes.txt");
		return ["lib/"];
	},
	"a file with the name of another once letters are composed otherwise": () => {
		put("docs/cafe\u0301.md");
		put("docs/caf\u00e9.md");
		return ["docs/cafe\u0301.md", "docs/caf\u00e9.md"];
	},
	"the tracked files in a folder of another name": () => {
		renameSync(at("docs"), at("Docs"));
		return ["Docs/Guide.md"];
	},
};

describe("what a look reports is all that would be lost, and nothing else, with", () => {
	for (const [what, arrange] of Object.entries(ODD)) {
		it(what, async () => {
			const named = arrange();
			const { files, roots } = await reported();
			for (const one of named) assert.ok([...files, ...roots].includes(one), `${JSON.stringify(one)} is not named`);
			const isBarred = (path: string) => roots.some((root) => path.startsWith(root));
			const same = unchanged();
			const tracked = git("ls-files", "-z")
				.split("\0")
				.filter((path) => path !== "");
			const lost = filesBelow(worktree).filter(
				(path) => path !== ".git" && !same.has(path) && !isKnown(path, tracked),
			);
			assert.deepEqual(
				[...new Set(files)].filter((path) => !isBarred(path)).sort(),
				lost.filter((path) => !isBarred(path)).sort(),
			);
			// A bar is about something that is there.
			const all = filesBelow(worktree);
			for (const root of roots)
				assert.ok(
					all.some((path) => path.startsWith(root)),
					root,
				);
		});
	}

	it("all of it at once", async () => {
		for (const what of [
			"names with everything in them",
			"changes git was told not to see",
			"repositories where nobody looks",
			"a pipe",
		]) {
			ODD[what]!();
		}
		const { files, roots } = await reported();
		assert.ok(files.length > 25);
		assert.equal(roots.length, 4);
	});

	it("more files than anyone can go through, as their number alone", async () => {
		mkdirSync(at("secret"));
		for (let one = 0; one <= 20_000; one += 1) writeFileSync(at(`secret/${one}`), "");
		assert.equal((await reported()).tooMany, 20_001);
	});

	it("a folder that can't be written to, wherever it is", async () => {
		put(".tmp/modules/a.go");
		put("src/closed/a.txt");
		for (const path of [".tmp/modules", "src/closed"]) chmodSync(at(path), 0o555);
		assert.deepEqual([...(await reported()).readOnly].sort(), [".tmp/modules/", "src/closed/"]);
	});
});
