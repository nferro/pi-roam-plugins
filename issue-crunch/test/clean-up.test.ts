// Cleaning up on the server, with a real git in a temporary folder: a finished run's worktree, branch and sessions go by
// themselves once nothing would be lost, everything else on the disk stays as it was, byte for byte, and each reason to keep
// keeps, one by one. What a person throws away is in `throw-away.test.ts`, what a cut or a restart leaves in `cut-short.test.ts`.
import assert from "node:assert/strict";
import {
	appendFileSync,
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { type Ctx, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import { refused, within } from "@earendil-works/pi-roam/v1/testing";
import type { Run } from "../contract.ts";
import type { WhyKind } from "../keep-rules.ts";
import { CleanStage, deleting, IGNORED } from "./clean-stage.ts";
import { commitOf } from "./fake-github.ts";
import { aWhile, type Board, eventually, pr } from "./review-stage.ts";

let s: CleanStage;
beforeEach(async () => {
	s = new CleanStage();
	await s.open();
});
afterEach(() => s.close());

const kinds = (why: readonly { readonly kind: WhyKind }[]) => why.map(({ kind }) => kind);

describe("a run whose pull request is merged", () => {
	it("goes with its worktree, its branch and its sessions, and takes nothing else along", () =>
		s.coding(async (ref, ctx) => {
			// A person's own things around it: another worktree, a branch, a stash, files not committed.
			s.on.git(["worktree", "add", "-q", "-b", "mine", join(s.on.worktrees, "11")]);
			writeFileSync(join(s.on.worktrees, "11", "notes.txt"), "mine\n");
			mkdirSync(join(s.on.worktrees, "1b"));
			writeFileSync(join(s.on.worktrees, "1b", "notes.txt"), "mine\n");
			appendFileSync(join(s.on.repository, "README.md"), "not committed\n");
			s.on.git(["branch", "crunch/1-issue"]);
			const { run, its, reviewer } = await s.reviewedPull(ref, 1, 50, ctx);
			s.fill(run.worktree);
			const world = s.world(run);
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(run.worktree), false);
			assert.deepEqual(s.world(run), world);
			assert.deepEqual([its.archived, reviewer.archived], [true, true]);
			assert.deepEqual(deleting(s.machines), [
				["worktree", "remove", run.worktree],
				["branch", "-D", run.branch],
			]);
			assert.ok(s.on.git(["ls-remote", "--heads", "origin", run.branch]), "its branch on GitHub stays");
			// Reopened, it starts from nothing.
			s.repository.pulls = [];
			s.repository.issues.get(1)!.open = true;
			await s.look(ref, ctx);
			await ref.queueIssue!({ issue: 1 }, ctx);
			const again = await s.run(ref, 1, "working", ctx);
			assert.equal(again.branch, `${run.branch}-2`, "the clone still names the one on GitHub");
			assert.equal(existsSync(join(again.worktree, ".tmp")), false);
		}));

	it("goes with the packages that Xcode downloaded into a build folder, which are repositories too", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.fill(run.worktree);
			for (const build of ["app/build-int", "app/build-unit/Example-abc"]) {
				for (const name of ["kit", "swift-log"]) s.download(join(run.worktree, build), name);
			}
			const world = s.world(run);
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.deepEqual([existsSync(run.worktree), s.world(run)], [false, world]);
		}));

	it("goes too when it was merged into an epic's branch, and its issue is still open", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.merged(50, 0);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(run.worktree), false);
		}));

	it("goes when GitHub has more commits than it, which are fetched to tell", () =>
		s.coding(async (ref, ctx) => {
			const { run, commit } = await s.reviewedPull(ref, 1, 50, ctx);
			// A person pushed one more before the merge, and the branch is gone from GitHub since.
			const author = join(s.on.folder, "author");
			s.on.git(["fetch", "-q", "origin"], author);
			s.on.git(["checkout", "-q", "--detach", commit], author);
			s.on.git(["commit", "-q", "--allow-empty", "-m", "a person's"], author);
			s.on.git(["push", "-q", "origin", `HEAD:refs/heads/${run.branch}`], author);
			s.change(50, { headRefOid: s.on.pull(50, run.branch) });
			s.on.git(["push", "-q", "origin", `:${run.branch}`], author);
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(run.worktree), false);
		}));

	it("waits until it was merged for ten minutes, and asks GitHub once", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			let asked = 0;
			s.repository.asked = (query) => {
				if (query.includes("pullRequest(number: $number)")) asked += 1;
			};
			for (let look = 0; look < 3; look += 1) await s.look(ref, ctx);
			await aWhile();
			assert.equal(asked, 0, "while it is among the open ones");
			s.merged(50, 1, 9);
			await s.look(ref, ctx);
			const soon = await s.left(ref, 1, ({ why }) => why[0]?.kind === "soon", ctx);
			assert.deepEqual([soon.pull, soon.worktree, soon.stage], [50, run.worktree, "idle"]);
			for (let look = 0; look < 3; look += 1) await s.look(ref, ctx);
			await aWhile();
			assert.deepEqual([asked, deleting(s.machines), existsSync(run.worktree)], [1, [], true]);
			s.pass(2 * 60_000);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(asked, 1);
		}));

	it("stays while an agent works on it, or a reviewer, and goes once they rest", () =>
		s.coding(async (ref, ctx) => {
			const { run, its } = await s.reviewedPull(ref, 1, 50, ctx);
			its.standing = "busy";
			s.merged(50, 1);
			await s.look(ref, ctx);
			const kept = await s.left(ref, 1, ({ why }) => why[0]?.kind === "busy", ctx);
			assert.equal(kept.stage, "idle");
			assert.deepEqual([deleting(s.machines), its.stopped, existsSync(run.worktree)], [[], false, true]);
			its.standing = "idle";
			await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
			await s.left(ref, 1, "gone", ctx);
		}));

	it("stays while a review of it has not come to its end", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.opened(ref, 1, 50, ctx);
			const reviewer = await s.reviewer(ref, 50, ctx);
			const stop = s.desk.stop.bind(s.desk);
			const { promise: held, resolve: release } = Promise.withResolvers<void>();
			s.desk.stop = async (session) => {
				await held;
				await stop(session);
			};
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, ({ why }) => why[0]?.kind === "busy", ctx);
			release();
			await eventually(() => reviewer.stopped, "the reviewer's end", ctx);
			await until(ref.reviews!, ({ length }) => length === 0, within("no review", ctx));
			assert.deepEqual([deleting(s.machines), existsSync(run.worktree)], [[], true]);
			await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(reviewer.archived, true);
		}));

	it("stays when an agent begins to work right before the removal, though its row doesn't say so yet", () =>
		s.coding(async (ref, ctx) => {
			const { run, its } = await s.reviewedPull(ref, 1, 50, ctx);
			let looks = 0;
			s.desk.rowOf = () => "idle";
			s.machines.after = async (argv) => {
				if (argv.includes("status") && ++looks === 2) its.standing = "busy";
			};
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, ({ why }) => why[0]?.kind === "busy", ctx);
			assert.deepEqual([looks, deleting(s.machines), existsSync(run.worktree)], [2, [], true]);
		}));

	it("does not archive a session that someone talks to while git removes", () =>
		s.coding(async (ref, ctx) => {
			const { its, reviewer } = await s.reviewedPull(ref, 1, 50, ctx);
			s.machines.before = async (argv) => {
				if (argv.includes("remove")) its.standing = "busy";
			};
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.deepEqual([its.archived, reviewer.archived], [false, true]);
		}));
});

type Arrange = (run: Run, ref: Board, ctx: Ctx<PiRoamPrincipal>) => unknown;

describe("a run whose pull request is merged is kept, with why,", () => {
	const git = (run: Run, ...args: string[]) => s.on.git(args, run.worktree);
	const write = (run: Run, file: string, words = "nowhere else\n") => writeFileSync(join(run.worktree, file), words);
	const REASONS: Readonly<Record<string, readonly [Arrange, WhyKind, name?: string, count?: number]>> = {
		"for a changed file": [(run) => appendFileSync(join(run.worktree, "README.md"), "x"), "changed", "README.md"],
		"for a staged file": [
			(run) => {
				write(run, "new.txt");
				git(run, "add", "new.txt");
			},
			"changed",
			"new.txt",
		],
		"for a deleted file": [(run) => rmSync(join(run.worktree, "README.md")), "changed", "README.md"],
		"for an untracked file deep down": [
			(run) => {
				mkdirSync(join(run.worktree, "a", "b"), { recursive: true });
				write(run, "a/b/c.txt");
			},
			"changed",
			"a/b/c.txt",
		],
		"for an untracked file that the clone is set to hide": [
			(run) => {
				s.on.git(["config", "status.showUntrackedFiles", "no"]);
				write(run, "lonely.txt");
			},
			"changed",
			"lonely.txt",
		],
		"for a file made executable, which the clone is set to ignore": [
			(run) => {
				s.on.git(["config", "core.fileMode", "false"]);
				chmodSync(join(run.worktree, "README.md"), 0o755);
			},
			"changed",
			"README.md",
		],
		"for another repository in it": [
			(run) => {
				git(run, "init", "-q", "theirs");
				write(run, "theirs/work.txt");
			},
			"changed",
			"theirs/",
		],
		"for a file whose changes git was told to assume away": [
			(run) => {
				git(run, "update-index", "--assume-unchanged", "README.md");
				write(run, "README.md");
			},
			"hidden",
			"README.md",
		],
		"for a file whose changes git was told to skip": [
			(run) => {
				git(run, "update-index", "--skip-worktree", "README.md");
				write(run, "README.md");
			},
			"hidden",
			"README.md",
		],
		"for an ignored file the board doesn't know": [
			(run) => {
				mkdirSync(join(run.worktree, "marketing"));
				write(run, "marketing/ledger.csv");
			},
			"ignored",
			"marketing/ledger.csv",
		],
		"for an ignored folder the board doesn't know": [
			(run) => {
				mkdirSync(join(run.worktree, "secret"));
				write(run, "secret/key");
			},
			"ignored",
			"secret/key",
		],
		"for an ignored file that is only called like build output": [
			(run) => write(run, "build-notes"),
			"ignored",
			"build-notes",
		],
		"for a commit after the merge": [
			(run) => git(run, "commit", "-q", "--allow-empty", "-m", "one more"),
			"commits",
			"one more",
		],
		"for another worktree inside, in a folder that is throwaway": [
			(run) => s.on.git(["worktree", "add", "-q", "-b", "inner", join(run.worktree, ".tmp", "inner")]),
			"inner",
			"/.tmp/inner",
		],
		"for a repository in a folder that is tracked": [
			(run) => {
				mkdirSync(join(run.worktree, "pkg"));
				write(run, "pkg/a.txt");
				git(run, "add", "pkg");
				git(run, "commit", "-q", "-m", "pkg");
				s.change(50, { headRefOid: git(run, "rev-parse", "HEAD") });
				s.on.git(["init", "-q"], join(run.worktree, "pkg"));
				s.on.git(["add", "."], join(run.worktree, "pkg"));
				s.on.git(["commit", "-q", "-m", "only here"], join(run.worktree, "pkg"));
			},
			"repository",
			"pkg/",
		],
		"for a repository in a folder that is throwaway": [
			(run) => s.repo(join(run.worktree, ".tmp", "other")),
			"repository",
			".tmp/other/",
		],
		"for another clone's worktree in a folder that is throwaway": [
			(run) => {
				const author = join(s.on.folder, "author");
				s.on.git(["worktree", "add", "-q", "-b", "theirs", join(run.worktree, ".tmp", "theirs")], author);
			},
			"repository",
			".tmp/theirs/",
		],
		"for a bare repository in a folder that is throwaway": [
			(run) => s.repo(join(run.worktree, "app", "build-int", "store.git"), "--bare"),
			"repository",
			"app/build-int/store.git/",
		],
		"for a repository whose .git is written in other letters": [
			(run) => {
				s.repo(join(run.worktree, ".tmp", "other"));
				renameSync(join(run.worktree, ".tmp", "other", ".git"), join(run.worktree, ".tmp", "other", ".Git"));
			},
			"repository",
			".tmp/other/",
		],
		"for package downloads that are not in a build folder": [
			(run) => s.download(join(run.worktree, ".tmp"), "kit"),
			"repository",
			".tmp/SourcePackages/checkouts/kit/",
			2,
		],
		"for package downloads deeper in a build folder than Xcode puts them": [
			(run) => s.download(join(run.worktree, "app", "build-int", "a", "b"), "kit"),
			"repository",
			"app/build-int/a/b/SourcePackages/checkouts/kit/",
			2,
		],
		"for a repository inside a package download": [
			(run) => s.repo(join(s.download(join(run.worktree, "app", "build-int"), "kit"), "checkouts", "kit", "mine")),
			"repository",
			"app/build-int/SourcePackages/checkouts/kit/mine/",
		],
		"for a repository that only lies where Xcode puts packages": [
			(run) => {
				const packages = s.download(join(run.worktree, "app", "build-unit"), "kit");
				s.repo(join(packages, "checkouts", "my-work"));
			},
			"repository",
			"app/build-unit/SourcePackages/checkouts/my-work/",
		],
		"for a bare repository without the checkout that Xcode puts beside it": [
			(run) => {
				const packages = s.download(join(run.worktree, "app", "build-unit"), "kit");
				s.repo(join(packages, "repositories", "my-work-1a2b3c4d"), "--bare");
			},
			"repository",
			"app/build-unit/SourcePackages/repositories/my-work-1a2b3c4d/",
		],
		"for another clone's worktree that lies where Xcode puts packages, with a download's name": [
			(run) => {
				const packages = s.download(join(run.worktree, "app", "build-unit"), "kit");
				const checkout = join(packages, "checkouts", "log");
				s.repo(join(packages, "repositories", "log-1a2b3c4d"), "--bare");
				s.on.git(["worktree", "add", "-q", "-b", "theirs", checkout], join(s.on.folder, "author"));
				writeFileSync(join(checkout, "work.txt"), "nowhere else\n");
			},
			"repository",
			"app/build-unit/SourcePackages/checkouts/log/",
			2,
		],
		"for a download whose .git is a link": [
			(run) => {
				const packages = s.download(join(run.worktree, "app", "build-unit"), "kit");
				renameSync(join(packages, "checkouts", "kit", ".git"), join(run.worktree, ".tmp", "store"));
				symlinkSync(join(run.worktree, ".tmp", "store"), join(packages, "checkouts", "kit", ".git"));
			},
			"repository",
			"",
			3,
		],
		"for a download with two repositories of its name": [
			(run) => {
				const packages = s.download(join(run.worktree, "app", "build-unit"), "kit");
				s.repo(join(packages, "repositories", "kit-ffffffff"), "--bare");
			},
			"repository",
			"",
			3,
		],
		"for a commit that only a ref of the worktree itself holds": [
			(run) => {
				const at = git(run, "commit-tree", "-m", "only here", "HEAD^{tree}");
				git(run, "update-ref", "refs/worktree/mine", at);
			},
			"refs",
			"refs/worktree/mine",
		],
		"for a submodule's repository that git keeps for it, though it has the submodule no more": [
			() => s.repo(join(s.on.repository, ".git", "worktrees", "1", "modules", "lib"), "--bare"),
			"modules",
			"lib",
		],
		"for files in the folder of a submodule that isn't checked out": [
			(run) => {
				const at = git(run, "rev-parse", "HEAD");
				git(run, "update-index", "--add", "--cacheinfo", `160000,${at},lib`);
				git(run, "commit", "-q", "-m", "lib");
				s.change(50, { headRefOid: git(run, "rev-parse", "HEAD") });
				mkdirSync(join(run.worktree, "lib"));
				write(run, "lib/notes.txt");
			},
			"submodule",
			"lib",
		],
		"for a folder that git could not empty": [
			(run) => {
				mkdirSync(join(run.worktree, ".tmp", "modules"));
				write(run, ".tmp/modules/a.go");
				chmodSync(join(run.worktree, ".tmp", "modules"), 0o555);
			},
			"readOnly",
			".tmp/modules/",
		],
		"for a file that is called like a tracked one but for letter case, which the clone is set to ignore": [
			(run) => {
				s.on.git(["config", "core.ignoreCase", "true"]);
				write(run, "readme.md");
			},
			"changed",
			"readme.md",
		],
		"for a change that a filter of the clone takes out before git looks": [
			(run) => {
				s.on.git(["config", "filter.strip.clean", "sed s/secret.*//"]);
				write(run, ".env", "key=secret1\n");
				write(run, ".gitattributes", ".env filter=strip\n");
				git(run, "add", ".");
				git(run, "commit", "-q", "-m", "env");
				s.change(50, { headRefOid: git(run, "rev-parse", "HEAD") });
				write(run, ".env", "key=secret2\n");
			},
			"hidden",
			".env",
		],
		"for a pipe that git never names": [
			(run) => s.on.git(["-c", "alias.pipe=!mkfifo", "pipe", join(run.worktree, "queue")]),
			"special",
			"queue",
		],
		"for a lock a person put on it": [(run) => s.on.git(["worktree", "lock", run.worktree]), "locked"],
		"for its branch checked out elsewhere too": [
			(run) => s.on.git(["worktree", "add", "-q", "--force", join(s.on.folder, "too"), run.branch]),
			"branchUsed",
			"/too",
		],
		"for another branch in its folder": [(run) => git(run, "checkout", "-q", "-b", "mine"), "taken"],
		"for a folder that is on no branch": [(run) => git(run, "checkout", "-q", "--detach"), "taken"],
		"for a link in place of its folder": [
			(run) => {
				renameSync(run.worktree, `${run.worktree}-moved`);
				symlinkSync(`${run.worktree}-moved`, run.worktree);
			},
			"taken",
		],
		"for a git that was cut short in it": [
			() => writeFileSync(join(s.on.repository, ".git", "worktrees", "1", "index.lock"), ""),
			"cut",
		],
		"for a submodule in it": [
			(run) => {
				const from = join(s.on.folder, "author");
				git(run, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", from, "lib");
				git(run, "commit", "-q", "-m", "lib");
				s.change(50, { headRefOid: git(run, "rev-parse", "HEAD") });
			},
			"submodule",
			"lib",
		],
		"for its folder moved elsewhere": [
			(run) => s.on.git(["worktree", "move", run.worktree, join(s.on.folder, "elsewhere")]),
			"moved",
		],
		"for a folder that is gone but still listed": [(run) => rmSync(run.worktree, { recursive: true }), "listed"],
		"for a pull request from another branch": [(_run) => s.change(50, { headRefName: "epic/all" }), "otherPull"],
		"for a last commit that nobody can fetch": [
			(run) => {
				s.change(50, { headRefOid: commitOf(77) });
				s.on.git(["update-ref", "-d", "refs/pull/50/head"], join(s.on.folder, "origin.git"));
				assert.ok(run);
			},
			"unknownCommits",
		],
		"for a clone that is gone": [() => renameSync(s.on.repository, join(s.on.folder, "away")), "machine"],
	};
	for (const [what, [arrange, kind, name, count = 1]] of Object.entries(REASONS)) {
		it(what, () =>
			s.coding(async (ref, ctx) => {
				const { run, its } = await s.reviewedPull(ref, 1, 50, ctx);
				s.fill(run.worktree);
				await arrange(run, ref, ctx);
				const before = s.all();
				s.merged(50, 1);
				await s.look(ref, ctx);
				const { why, stage } = await s.left(ref, 1, ({ why }) => kinds(why).includes(kind), ctx);
				assert.equal(stage, "idle");
				const found = why.find((one) => one.kind === kind)!;
				if (name !== undefined) assert.ok(found.names[0]!.endsWith(name), JSON.stringify(found));
				if (name !== undefined) assert.equal(found.count, count);
				await aWhile();
				assert.deepEqual(deleting(s.machines), []);
				assert.deepEqual(s.all(), before);
				assert.equal(its.archived, false);
			}),
		);
	}

	it("for a folder in it that can't be read, as nobody knows what is in that", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			const closed = join(run.worktree, "closed");
			mkdirSync(closed);
			writeFileSync(join(closed, "work.txt"), "nowhere else\n");
			chmodSync(closed, 0o000);
			try {
				s.merged(50, 1);
				await s.look(ref, ctx);
				const { why } = await s.left(ref, 1, ({ why }) => why[0]?.kind === "unsure", ctx);
				assert.match(why[0]!.detail, /closed.*Permission denied/);
				assert.deepEqual(deleting(s.machines), []);
			} finally {
				chmodSync(closed, 0o755);
			}
			assert.ok(existsSync(join(closed, "work.txt")));
		}));

	it("and all that speaks against it is named at once", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			write(run, "a.txt");
			write(run, "b\u202etxt.sh");
			writeFileSync(join(run.worktree, "ledger.csv"), "x");
			git(run, "commit", "-q", "--allow-empty", "-m", "more");
			s.merged(50, 1);
			await s.look(ref, ctx);
			const { why, checkedAt } = await s.left(ref, 1, ({ why }) => why.length > 1, ctx);
			assert.deepEqual(kinds(why), ["commits", "changed", "ignored"]);
			assert.deepEqual(why[1]?.names, ["a.txt", "b\uFFFDtxt.sh"], "nothing in a name hides another part of it");
			assert.equal(why[0]?.detail, "50");
			assert.ok(checkedAt > 0);
		}));
});

describe("what GitHub says", () => {
	it("of an older pull request is not kept for a newer one", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.merged(50, 0);
			const { promise: asked, resolve } = Promise.withResolvers<void>();
			const { promise: answers, resolve: answer } = Promise.withResolvers<void>();
			let hold = true;
			// The answer about #50 is on its way while the agent reports #51.
			s.repository.hearing = async (number) => {
				if (number !== 50 || !hold) return;
				hold = false;
				resolve();
				await answers;
			};
			await s.look(ref, ctx);
			await asked;
			s.push(run, 51, "b.txt");
			await s.report(run.session, 1, pr(51));
			answer();
			await s.look(ref, ctx);
			await aWhile();
			assert.deepEqual([ref.remains!.value, existsSync(run.worktree)], [[], true], "it is open");
			const reviewer = await s.reviewer(ref, 51, ctx);
			await s.reviewed(reviewer.session, 51, s.head(51));
			s.merged(51, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
		}));

	it("is asked again when a person checks one that was closed, as it may have been merged since", () =>
		s.coding(async (ref, ctx) => {
			await s.reviewedPull(ref, 1, 50, ctx);
			s.change(50, { state: "CLOSED" });
			await s.look(ref, ctx);
			await s.left(ref, 1, ({ why }) => why[0]?.kind === "closed", ctx);
			// Opened again and merged between two looks: no look ever lists it.
			s.merged(50, 1);
			await s.look(ref, ctx);
			await aWhile();
			await s.left(ref, 1, ({ why }) => why[0]?.kind === "closed", ctx);
			await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
			await s.left(ref, 1, "gone", ctx);
		}));
});

describe("what was kept", () => {
	it("is looked at again once a day, not at every look, and goes when nothing speaks against it any more", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			writeFileSync(join(run.worktree, "new.txt"), "x");
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, ({ why }) => kinds(why).includes("changed"), ctx);
			rmSync(join(run.worktree, "new.txt"));
			const ran = s.machines.ran.length;
			for (let look = 0; look < 3; look += 1) await s.look(ref, ctx);
			await aWhile();
			assert.equal(s.machines.ran.length, ran, "no command at all");
			s.pass(23 * 60 * 60_000);
			await s.look(ref, ctx);
			await aWhile();
			assert.equal(s.machines.ran.length, ran);
			s.pass(60 * 60_000);
			await s.look(ref, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(run.worktree), false);
		}));

	it("is looked at when a person asks, on their rights when whoever queued it lost theirs", async () => {
		const leo = await s.k.person("Leo");
		await s.coding(async (ref, ctx) => {
			await s.as(leo, async (his, inner) => {
				await s.reviewedPull(his, 1, 50, inner);
			});
			s.machines.barred.add(leo.person);
			const ran = s.machines.ran.length;
			s.merged(50, 1);
			await s.look(ref, ctx);
			await s.left(ref, 1, ({ why }) => why[0]?.kind === "queuer", ctx);
			assert.equal(s.machines.ran.length, ran, "no command at all");
			await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
			await s.left(ref, 1, "gone", ctx);
		});
	});

	it("stays when its pull request was closed without a merge, and is never removed by itself", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.change(50, { state: "CLOSED" });
			s.repository.issues.get(1)!.open = false;
			await s.look(ref, ctx);
			const kept = await s.left(ref, 1, ({ checkedAt }) => checkedAt > 0, ctx);
			assert.deepEqual([kinds(kept.why), kept.mayThrow], [["closed"], true]);
			s.pass(3 * 24 * 60 * 60_000);
			await s.look(ref, ctx);
			await s.left(ref, 1, ({ checkedAt }) => checkedAt > kept.checkedAt, ctx);
			assert.deepEqual([deleting(s.machines), existsSync(run.worktree)], [[], true]);
			// Opened again, it is under way, and asked about anew once that is over.
			s.change(50, { state: "OPEN" });
			await s.look(ref, ctx);
			await s.left(ref, 1, ({ why }) => why[0]?.kind === "openPull", ctx);
			s.merged(50, 0);
			s.pass(2 * 60 * 60_000);
			await s.look(ref, ctx);
			await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
			await s.left(ref, 1, "gone", ctx);
		}));

	it("stays when only its issue was closed, and its pull request goes back to nobody", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.change(50, { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" });
			s.repository.issues.get(1)!.open = false;
			await s.look(ref, ctx);
			await s.run(ref, 1, "stopped", ctx);
			const kept = await s.left(ref, 1, ({ checkedAt }) => checkedAt > 0, ctx);
			assert.deepEqual([kinds(kept.why), kept.pull], [["openPull"], 50]);
			await refused(s.sendBack(ref, 50, "", ctx), "forbidden", "noSendBack");
			await s.look(ref, ctx);
			await aWhile();
			assert.deepEqual(
				[(await s.run(ref, 1, "stopped", ctx)).session, existsSync(run.worktree)],
				[run.session, true],
			);
		}));

	it("is forgotten when a person removed it, once git doesn't list it any more either, and its branch stays", () =>
		s.coding(async (ref, ctx) => {
			const { run } = await s.reviewedPull(ref, 1, 50, ctx);
			s.on.git(["commit", "-q", "--allow-empty", "-m", "only here"], run.worktree);
			const work = s.on.git(["rev-parse", "HEAD"], run.worktree);
			rmSync(run.worktree, { recursive: true });
			s.merged(50, 1);
			await s.look(ref, ctx);
			const { why } = await s.left(ref, 1, ({ why }) => why[0]?.kind === "listed", ctx);
			assert.match(why[0]!.detail, /worktree' prune|worktree prune/);
			s.on.git(["worktree", "prune"]);
			await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
			await s.left(ref, 1, "gone", ctx);
			assert.deepEqual(deleting(s.machines), []);
			assert.equal(s.on.git(["rev-parse", run.branch]), work);
		}));

	it("stays known while its issue is open, though its folder is gone: its branch may be built on", () =>
		s.coding(async (ref, ctx) => {
			await ref.queueIssue!({ issue: 1 }, ctx);
			const run = await s.run(ref, 1, "working", ctx);
			s.on.git(["commit", "-q", "--allow-empty", "-m", "half of it"], run.worktree);
			await ref.stopRun!({ issue: 1 }, ctx);
			await s.run(ref, 1, ({ stage, halting }) => stage === "stopped" && !halting, ctx);
			s.on.git(["worktree", "remove", run.worktree]);
			await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
			const { why } = await s.left(ref, 1, ({ checkedAt }) => checkedAt > 0, ctx);
			assert.deepEqual(kinds(why), ["unmerged", "gone"]);
			await ref.queueIssue!({ issue: 1 }, ctx);
			const again = await s.run(ref, 1, "working", ctx);
			assert.equal(s.on.git(["log", "-1", "--format=%s"], again.worktree), "half of it");
		}));

	it("stays known when the board follows another repository, whose issues have the same numbers", () =>
		s.coding(async (ref, ctx) => {
			const { run, its } = await s.reviewedPull(ref, 1, 50, ctx);
			s.fill(run.worktree);
			await ref.setRepo!({ repo: "acme/site" }, ctx);
			const left = await s.left(ref, 1, ({ orphan }) => orphan !== "", ctx);
			assert.deepEqual([left.repo, left.worktree, left.pull], ["acme/app", run.worktree, 50]);
			assert.deepEqual(ref.runs!.value, []);
			s.merged(50, 0);
			s.pass(2 * 60 * 60_000);
			await s.look(ref, ctx);
			await until(ref.remains!, ({ length }) => length === 0, within("its end", ctx));
			assert.deepEqual([existsSync(run.worktree), its.archived], [false, true]);
		}));
});

it("a run is found again after the pull request came back to its agent, was stopped there and merged by a person", () =>
	s.coding(async (ref, ctx) => {
		const { run } = await s.reviewedPull(ref, 1, 50, ctx);
		s.change(50, { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" });
		await s.look(ref, ctx);
		await s.run(ref, 1, "working", ctx);
		await ref.stopRun!({ issue: 1 }, ctx);
		await s.run(ref, 1, ({ stage, halting, report }) => stage === "stopped" && !halting && report === null, ctx);
		s.desk.of(run.session).standing = "stopped";
		s.merged(50, 1);
		await s.look(ref, ctx);
		await s.left(ref, 1, "gone", ctx);
		assert.equal(existsSync(run.worktree), false);
	}));

it("a run that a person starts anew is not cleaned up for its old pull request", () =>
	s.coding(async (ref, ctx) => {
		const { run } = await s.reviewedPull(ref, 1, 50, ctx);
		s.change(50, { state: "CLOSED" });
		await s.look(ref, ctx);
		await s.left(ref, 1, ({ why }) => why[0]?.kind === "closed", ctx);
		await ref.queueIssue!({ issue: 1 }, ctx);
		const again = await s.run(ref, 1, ({ stage, session }) => stage === "working" && session !== run.session, ctx);
		assert.equal(again.worktree, run.worktree);
		await ref.stopRun!({ issue: 1 }, ctx);
		s.merged(50, 0);
		await s.look(ref, ctx);
		await aWhile();
		const left = await s.left(ref, 1, ({ stage }) => stage === "idle", ctx);
		assert.deepEqual([kinds(left.why), left.pull, existsSync(run.worktree)], [["unmerged"], 0, true]);
	}));

it("two boards on one clone: one removal or fetch at a time, and each removes only what is its own", async () => {
	let at = 0;
	let most = 0;
	const isAlone = (argv: readonly string[]) => argv.includes("fetch") || argv.includes("remove");
	s.machines.before = async (argv) => {
		if (isAlone(argv)) most = Math.max(most, ++at);
		if (argv.includes("remove")) await aWhile();
	};
	s.machines.after = async (argv) => {
		if (isAlone(argv)) at -= 1;
	};
	const other = await s.k.thingIn(s.k.pi, "Same", { repo: "acme/app" });
	await s.coding(async (ref, ctx) => {
		await s.k.holding(s.ann, s.k.pi, other, async (same, inner) => {
			await until(same.snapshot!, (now) => now !== null, within("the other's look", inner));
			await same.setWorkplace!(ref.workplace!.value!, inner);
			const first = await s.reviewedPull(ref, 1, 50, ctx);
			await same.queueIssue!({ issue: 2 }, inner);
			const second = await s.run(same, 2, "working", inner);
			writeFileSync(join(second.worktree, "half.txt"), "half of it\n");
			s.merged(50, 1);
			await s.look(ref, ctx);
			await eventually(() => s.machines.ran.some(({ argv }) => argv.includes("status")), "the look", ctx);
			await same.queueIssue!({ issue: 3 }, inner);
			await s.left(ref, 1, "gone", ctx);
			assert.equal(existsSync(first.run.worktree), false);
			assert.equal(readFileSync(join(second.worktree, "half.txt"), "utf8"), "half of it\n");
			assert.deepEqual(
				deleting(s.machines).map((argv) => argv.at(-1)),
				[first.run.worktree, first.run.branch],
			);
		});
	});
	assert.equal(most, 1);
});

it("a worktrees folder behind a link, and letters in another case, are the same place", async () => {
	mkdirSync(join(s.on.folder, "disk"));
	symlinkSync(join(s.on.folder, "disk"), s.on.worktrees);
	await s.coding(async (ref, ctx) => {
		const { run } = await s.reviewedPull(ref, 1, 50, ctx);
		s.fill(run.worktree);
		const inner = join(run.worktree, ".tmp", "inner");
		s.on.git(["worktree", "add", "-q", "-b", "inner", inner]);
		s.merged(50, 1);
		await s.look(ref, ctx);
		await s.left(ref, 1, ({ why }) => why[0]?.kind === "inner", ctx);
		s.on.git(["worktree", "remove", inner]);
		await ref.checkRemains!({ issue: 1, orphan: "" }, ctx);
		await s.left(ref, 1, "gone", ctx);
		assert.equal(existsSync(join(s.on.folder, "disk", "1")), false);
		assert.ok(existsSync(join(s.on.folder, "disk")));
	});
});

it("runs these git commands and no others on a machine", () =>
	s.coding(async (ref, ctx) => {
		const { run } = await s.reviewedPull(ref, 1, 50, ctx);
		s.fill(run.worktree);
		await s.report(run.session, 1, pr(50));
		s.merged(50, 1);
		await s.look(ref, ctx);
		await s.left(ref, 1, "gone", ctx);
		assert.ok(IGNORED.length > 0);
		assert.deepEqual(
			[...new Set(s.machines.ran.map(({ argv }) => argv[0]))].sort(),
			["find", "git"],
			"no rm, no shell",
		);
		for (const { argv } of s.machines.ran.filter((one) => one.argv[0] === "find")) {
			const [, dashes, folder, ...words] = argv;
			assert.deepEqual([dashes, folder], ["--", run.worktree]);
			// It prints names, and does nothing with them.
			assert.ok(
				words.every((word) =>
					/^([()!]|-o|-iname|-type|-perm|-print0|-700|[dfl]|\.git|\.hg|\.jj|head|objects|refs|workspace-state\.json)$/.test(
						word,
					),
				),
			);
		}
		for (const { argv } of s.machines.ran) {
			for (const word of ["clean", "reset", "prune", "update-ref", "gc", "checkout", "--force", "-f", "rm"]) {
				assert.equal(argv.includes(word), false, `${word} in ${argv.join(" ")}`);
			}
		}
		assert.equal(deleting(s.machines).length, 2);
	}));
