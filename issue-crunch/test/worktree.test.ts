// A run's worktree with a real git, step by step: what is there is never touched unless it is the run's own, whatever the
// store says; what was cut short goes on, or says what a person can do; and pushed work is not left out. Every "a person
// runs" here takes the very commands the failure names.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT, type Context, withCancel } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { Trouble } from "../contract.ts";
import { type Commands, commandsFor, type Ran, type Site } from "../machine.ts";
import type { Tree } from "../runs.ts";
import { Turns } from "../turns.ts";
import { type Git, whoseIs } from "../whose.ts";
import { makeWorktree } from "../worktree.ts";
import { type Clone, clone } from "./clone.ts";
import { FakeMachines } from "./fake-machines.ts";

const BRANCH = "crunch/1-a";
const MAC = "mac" as MachineId;
const ann = ids.person("ann");

let on: Clone;
let machines: FakeMachines;
beforeEach(() => {
	on = clone();
	machines = new FakeMachines();
});
afterEach(() => on.remove());

/** A run as its worktree has it: how far that is, and whether an agent was at work in it. */
type Run = { tree: Tree; worked: boolean; branch: string; worktree: string; script: string };
const aRun = (more: Partial<Run> = {}): Run => ({
	tree: "none",
	worked: false,
	branch: BRANCH,
	worktree: join(on.worktrees, "1"),
	script: "",
	...more,
});

/** Starts `run` once, as the loop does. `ended`: a person ended it. */
async function start(
	run: Run,
	{ ended = BACKGROUND_CONTEXT, fetches = new Turns() }: { ended?: Context; fetches?: Turns } = {},
	context = BACKGROUND_CONTEXT,
): Promise<Trouble | undefined> {
	const { tree, worked, branch, worktree, script } = run;
	return makeWorktree(
		{
			issue: 1,
			place: { base: "main", branch, machine: MAC, repository: on.repository, worktree, tree, worked },
			script,
			commands: commandsFor(machines, {} as Site, { queuer: ann, setter: ann }),
			claim: async (as) => {
				run.tree = "claimed";
				run.branch = as;
				return undefined;
			},
			mark: async (to) => {
				run.tree = to;
			},
			fetches,
			pauseMs: 20,
			ended,
		},
		context,
	);
}

/** Does what `trouble` says a person can: every line of it that is a command. */
function asAPerson({ detail }: Trouble): void {
	const commands = detail.split("\n").filter((line) => /^(git|rm) /.test(line));
	assert.ok(commands.length > 0, detail);
	for (const command of commands) execFileSync("sh", ["-ec", command], { cwd: "/", stdio: "pipe" });
}

/** The connection drops: before the first command with `word`, or once it is done and before anyone hears so. */
function dropped(when: "before" | "after", word: string): void {
	machines[when] = async (argv) => {
		if (!argv.includes(word)) return;
		machines[when] = async () => {};
		throw new Error("the connection dropped");
	};
}

const head = (folder: string) => on.git(["symbolic-ref", "--short", "HEAD"], folder);
const CLAIMS = ["claimed", "made", "ready"] as const;

describe("a folder that is there", () => {
	it("is gone on with when git finished it unheard, with every change in it", async () => {
		const run = aRun();
		dropped("after", "add");
		await assert.rejects(start(run), /dropped/);
		assert.equal(run.tree, "claimed");
		writeFileSync(join(run.worktree, "README.md"), "a person's words\n");
		writeFileSync(join(run.worktree, "new.txt"), "more of them\n");
		const before = on.bytes(run.worktree);
		assert.equal(await start(run), undefined);
		assert.equal(run.tree, "ready");
		assert.deepEqual(on.bytes(run.worktree), before);
		assert.equal(readFileSync(join(run.worktree, "README.md"), "utf8"), "a person's words\n");
	});

	it("is left alone when it is someone else's worktree, however far the run believes to be", async () => {
		const run = aRun();
		dropped("before", "add");
		await assert.rejects(start(run), /dropped/);
		on.git(["worktree", "add", "-q", "-b", "mine", run.worktree]);
		writeFileSync(join(run.worktree, "README.md"), "a person's words\n");
		const before = on.bytes(run.worktree);
		for (const tree of CLAIMS) {
			const trouble = await start({ ...run, tree, script: "touch setup-ran" });
			assert.equal(trouble?.step, "folderTaken", tree);
			assert.match(trouble?.detail ?? "", /refs\/heads\/mine/);
		}
		assert.deepEqual(on.bytes(run.worktree), before);
		assert.equal(head(run.worktree), "mine");
	});

	it("is left alone when it is a plain folder, a file, a link or another repository", async () => {
		const place = join(on.worktrees, "1");
		mkdirSync(on.worktrees);
		const kinds: Record<string, () => void> = {
			folder: () => {
				mkdirSync(place);
				writeFileSync(join(place, "notes.txt"), "mine\n");
			},
			file: () => writeFileSync(place, "mine\n"),
			link: () => symlinkSync(on.repository, place),
			dangling: () => symlinkSync(join(on.folder, "nowhere"), place),
			repository: () => {
				on.git(["init", "-q", "-b", BRANCH, place]);
				writeFileSync(join(place, "notes.txt"), "mine\n");
			},
			// On the very same branch, but from another clone.
			elsewhere: () => on.git(["worktree", "add", "-q", "-b", BRANCH, place], join(on.folder, "author")),
		};
		appendFileSync(join(on.repository, "README.md"), "not committed\n");
		for (const [kind, make] of Object.entries(kinds)) {
			make();
			const before = [on.bytes(place), on.bytes(on.repository)];
			for (const tree of ["none", ...CLAIMS] as const) {
				assert.equal((await start(aRun({ tree })))?.step, "folderTaken", `${kind}, ${tree}`);
			}
			assert.deepEqual([on.bytes(place), on.bytes(on.repository)], before, kind);
			rmSync(place, { recursive: true });
		}
	});

	it("is not the run's own when it is a folder in a worktree on its branch", async () => {
		const outer = join(on.folder, "outer");
		on.git(["worktree", "add", "-q", "-b", BRANCH, outer]);
		mkdirSync(join(outer, "1"));
		const commands = commandsFor(machines, {} as Site, { queuer: ann, setter: ann });
		const git: Git = (args, cwd, asks) =>
			commands.run(["git", ...args], { cwd, seconds: 9, asks: asks !== undefined }, BACKGROUND_CONTEXT);
		const at = (worktree: string) =>
			whoseIs(
				git,
				commands,
				{ worktree, branch: BRANCH },
				{ top: on.repository, common: join(on.repository, ".git") },
				BACKGROUND_CONTEXT,
			);
		assert.equal((await at(outer)).kind, "ours");
		assert.equal((await at(join(outer, "1"))).kind, "taken");
	});

	it("is the run's own through a linked folder above it as well", async () => {
		mkdirSync(join(on.folder, "disk"));
		symlinkSync(join(on.folder, "disk"), on.worktrees);
		const run = aRun();
		assert.equal(await start(run), undefined);
		for (const tree of CLAIMS) assert.equal(await start({ ...run, tree }), undefined, tree);
	});
});

describe("a worktrees folder inside the clone", () => {
	/** The clone with a person's changes, and a plain folder of theirs in it. */
	const dirty = () => {
		appendFileSync(join(on.repository, "README.md"), "not committed\n");
		mkdirSync(join(on.repository, "tools", "1"), { recursive: true });
		writeFileSync(join(on.repository, "tools", "1", "notes.txt"), "mine\n");
	};
	const refusedThere = async (worktree: string) => {
		const before = on.bytes(on.repository);
		for (const tree of ["none", ...CLAIMS] as const) {
			assert.equal((await start(aRun({ tree, worktree })))?.step, "insideClone", tree);
		}
		assert.deepEqual(on.bytes(on.repository), before);
		assert.equal(on.git(["worktree", "list"]).split("\n").length, 1);
	};

	it("is refused, with a colon in the path too", async () => {
		on.remove();
		on = clone("a:b");
		dirty();
		await refusedThere(join(on.repository, "tools", "1"));
		await refusedThere(join(on.repository, "not", "there", "yet", "1"));
		await refusedThere(join(on.repository, ".git", "1"));
	});

	it("is refused when it is inside another worktree of the clone", async () => {
		on.git(["worktree", "add", "-q", "-b", "mine", join(on.folder, "mine")]);
		assert.equal((await start(aRun({ worktree: join(on.folder, "mine", "wt", "1") })))?.step, "insideClone");
		// The repository folder may be a worktree itself: then the clone around the others is as little a place for them.
		const clone = on.repository;
		on = { ...on, repository: join(on.folder, "mine") };
		assert.equal((await start(aRun({ worktree: join(clone, "wt", "1") })))?.step, "insideClone");
	});

	it("is refused when a link leads there, or into another repository in it", async () => {
		dirty();
		symlinkSync(join(on.repository, "tools"), on.worktrees);
		await refusedThere(join(on.worktrees, "1"));
		on.git(["init", "-q", join(on.repository, "vendor")]);
		symlinkSync(join(on.repository, "vendor"), join(on.folder, "wt2"));
		await refusedThere(join(on.folder, "wt2", "1"));
	});
});

describe("a worktree that git left half made", () => {
	/** Starts `run` on a clone whose checkout takes long, and kills git in the middle of it, as a server's end does. */
	async function killed(run: Run): Promise<void> {
		on.git(["config", "filter.slow.smudge", "sleep 20; cat"]);
		writeFileSync(join(on.repository, ".git", "info", "attributes"), "* filter=slow\n");
		const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
		const starting = assert.rejects(start(run, {}, context));
		const lock = join(on.repository, ".git", "worktrees", "1", "index.lock");
		while (!existsSync(lock)) await new Promise((resolve) => setTimeout(resolve, 5));
		cancel(new Error("the server ends"));
		await starting;
		// Pi kills the whole group; the kill is not waited for.
		await new Promise((resolve) => setTimeout(resolve, 200));
		on.git(["config", "--unset", "filter.slow.smudge"]);
		assert.equal(existsSync(lock), true, "git was in the middle of it");
	}

	it("is not mended but named, with the commands that clear it, which let the next try through", async () => {
		const run = aRun();
		await killed(run);
		assert.equal(run.tree, "claimed");
		const admin = join(on.repository, ".git", "worktrees", "1");
		const before = [on.bytes(run.worktree), on.bytes(admin)];
		const trouble = await start(run);
		assert.equal(trouble?.step, "halfMade");
		assert.ok(trouble?.detail.includes(run.worktree));
		assert.equal((await start(run))?.step, "halfMade", "again and again");
		assert.deepEqual([on.bytes(run.worktree), on.bytes(admin)], before, "no lock, file or folder is gone");
		asAPerson(trouble!);
		assert.equal(await start(run), undefined);
		assert.equal(head(run.worktree), BRANCH);
		assert.equal(on.git(["status", "--porcelain"], run.worktree), "");
	});

	it("is named as locked when all of it is there but a git was killed in it, and nobody's work is cleared", async () => {
		const run = aRun();
		await start(run);
		writeFileSync(join(run.worktree, "README.md"), "half an hour's work\n");
		const lock = join(on.repository, ".git", "worktrees", "1", "index.lock");
		writeFileSync(lock, "");
		const trouble = await start(run);
		assert.equal(trouble?.step, "gitLocked");
		assert.equal(existsSync(lock), true);
		asAPerson(trouble!);
		assert.equal(await start(run), undefined);
		assert.equal(readFileSync(join(run.worktree, "README.md"), "utf8"), "half an hour's work\n");
	});

	it("gets every file back by the commands named, when an agent had worked on its branch, and loses none", async () => {
		const run = aRun();
		await start(run);
		run.worked = true;
		on.git(["worktree", "remove", run.worktree]);
		await killed(run);
		// What came to be there since stays as it is.
		writeFileSync(join(run.worktree, "notes.txt"), "a person's\n");
		const trouble = await start(run);
		assert.equal(trouble?.step, "gitLocked");
		asAPerson(trouble!);
		assert.equal(await start(run), undefined);
		assert.equal(on.git(["status", "--porcelain"], run.worktree), "?? notes.txt");
		assert.equal(readFileSync(join(run.worktree, "notes.txt"), "utf8"), "a person's\n");
	});

	it("waits for a git that is still at work in it", async () => {
		const run = aRun();
		await start(run);
		const lock = join(on.repository, ".git", "worktrees", "1", "index.lock");
		writeFileSync(lock, "");
		setTimeout(() => rmSync(lock), 30);
		assert.equal(await start(run), undefined);
	});

	it("does not come from a person ending the run: git finishes, and the setup is what is cut short", async () => {
		const run = aRun({ script: "touch begun; sleep 20" });
		const { context: ended, cancel } = withCancel(BACKGROUND_CONTEXT);
		machines.before = async (argv) => {
			if (argv.includes("add")) cancel(new Error("ended"));
		};
		await assert.rejects(start(run, { ended }), /ended/);
		assert.equal(on.git(["status", "--porcelain"], run.worktree), "");
		assert.equal(existsSync(join(run.worktree, "begun")), false);
	});
});

describe("git fetch", () => {
	it("runs once at a time in a clone, whatever that is called, so none fails another", async () => {
		const other = join(on.folder, "same");
		symlinkSync(on.repository, other);
		let at = 0;
		let most = 0;
		machines.before = async (argv) => {
			if (argv.includes("fetch")) most = Math.max(most, ++at);
		};
		machines.after = async (argv) => {
			if (argv.includes("fetch")) at -= 1;
		};
		const fetches = new Turns();
		for (let round = 0; round < 6; round += 1) {
			on.commitTo("main", `round-${round}.txt`);
			const runs = [1, 2, 3].map((n) =>
				aRun({ branch: `crunch/${round}${n}`, worktree: join(on.worktrees, `${round}${n}`) }),
			);
			const repository = on.repository;
			const starts = runs.map((run, n) => {
				on = { ...on, repository: n === 1 ? other : repository };
				return start(run, { fetches });
			});
			on = { ...on, repository };
			assert.deepEqual(await Promise.all(starts), [undefined, undefined, undefined], `round ${round}`);
		}
		assert.equal(most, 1);
	});

	it("is tried three times, a moment apart, before the run fails", async () => {
		on.commitTo("main", "more.txt");
		const lock = join(on.repository, ".git", "refs", "remotes", "origin", "main.lock");
		mkdirSync(dirname(lock), { recursive: true });
		writeFileSync(lock, "");
		let tries = 0;
		machines.after = async (argv) => {
			if (argv.includes("fetch") && ++tries === 2) rmSync(lock, { force: true });
		};
		assert.equal(await start(aRun()), undefined);
		assert.equal(tries, 3);
		on.git(["remote", "set-url", "origin", join(on.folder, "nowhere.git")]);
		tries = 0;
		assert.equal((await start(aRun({ branch: "b", worktree: join(on.worktrees, "2") })))?.step, "fetch");
		assert.equal(tries, 3);
	});

	it("takes nothing away from the clone, whatever that is set to", async () => {
		on.commitTo("old", "old.txt");
		on.git(["fetch", "-q", "origin"]);
		on.git(["push", "-q", "origin", ":old"], join(on.folder, "author"));
		on.git(["config", "fetch.prune", "true"]);
		on.git(["config", "gc.auto", "1"]);
		writeFileSync(join(on.repository, ".git", "FETCH_HEAD"), "a person's\n");
		assert.equal(await start(aRun()), undefined);
		assert.ok(on.git(["rev-parse", "--verify", "refs/remotes/origin/old"]));
		assert.equal(readFileSync(join(on.repository, ".git", "FETCH_HEAD"), "utf8"), "a person's\n");
	});
});

it("git fetch writes nothing but origin's branches, in a clone set up as a mirror too", async () => {
	on.git(["config", "--add", "remote.origin.fetch", "+refs/heads/*:refs/heads/*"]);
	on.git(["config", "--add", "remote.origin.fetch", "+refs/*:refs/*"]);
	on.git(["config", "remote.origin.tagOpt", "--tags"]);
	on.commitTo("feature", "theirs.txt");
	on.git(["tag", "v1"], join(on.folder, "author"));
	on.git(["push", "-q", "origin", "v1"], join(on.folder, "author"));
	// A person's own work on the branch of that name, not pushed.
	on.git(["checkout", "-q", "-b", "feature"]);
	on.git(["commit", "-q", "--allow-empty", "-m", "not pushed"]);
	// Git itself refuses to fetch into a branch that is checked out, and into no other.
	on.git(["checkout", "-q", "-b", "desk", "main"]);
	on.commitTo("main", "more.txt");
	const refs = () => on.git(["for-each-ref", "--format=%(refname) %(objectname)"]).split("\n");
	const own = () => refs().filter((ref) => !ref.startsWith("refs/remotes/origin/"));
	const before = own();
	assert.equal(await start(aRun()), undefined);
	assert.deepEqual(
		own().filter((ref) => !ref.startsWith(`refs/heads/${BRANCH} `)),
		before,
	);
	const newest = on.git(["rev-parse", "main"], join(on.folder, "author"));
	assert.equal(on.git(["rev-parse", "refs/remotes/origin/main"]), newest);
});

describe("a branch", () => {
	it("that a failed try left is the run's own at the next one", async () => {
		mkdirSync(on.worktrees);
		chmodSync(on.worktrees, 0o555);
		const run = aRun();
		const trouble = await start(run);
		assert.equal(trouble?.step, "worktree");
		assert.match(trouble?.detail ?? "", /ermission denied/);
		assert.ok(on.git(["rev-parse", "--verify", `refs/heads/${BRANCH}`]), "git takes back the folder alone");
		chmodSync(on.worktrees, 0o755);
		assert.equal(await start(run), undefined);
		assert.equal(head(run.worktree), BRANCH);
	});

	/** Has an agent push a commit from `run`'s worktree. */
	const pushed = (run: Run): string => {
		run.worked = true;
		on.git(["commit", "-q", "--allow-empty", "-m", "half of it"], run.worktree);
		on.git(["push", "-q", "origin", BRANCH], run.worktree);
		return on.git(["rev-parse", "HEAD"], run.worktree);
	};

	it("that is gone here but was pushed is taken from there, with all its work", async () => {
		const run = aRun();
		await start(run);
		const work = pushed(run);
		on.git(["worktree", "remove", run.worktree]);
		on.git(["branch", "-D", BRANCH]);
		assert.equal(await start(run), undefined);
		assert.equal(on.git(["rev-parse", "HEAD"], run.worktree), work);
		assert.equal(head(run.worktree), BRANCH);
	});

	it("with work in it that no agent of the run can have done is someone else's", async () => {
		const run = aRun();
		dropped("before", "add");
		await assert.rejects(start(run), /dropped/);
		on.git(["checkout", "-q", "-b", BRANCH]);
		on.git(["commit", "-q", "--allow-empty", "-m", "a person's"]);
		on.git(["checkout", "-q", "main"]);
		const theirs = on.git(["rev-parse", BRANCH]);
		assert.deepEqual(await start(run), { step: "branchTaken", detail: BRANCH });
		assert.equal(on.git(["rev-parse", BRANCH]), theirs);
		// The same work after an agent was there may well be its own.
		assert.equal(await start({ ...run, worked: true }), undefined);
	});

	it("on GitHub that no agent of the run can have pushed is someone else's", async () => {
		on.commitTo(BRANCH, "theirs.txt");
		const trouble = await start(aRun({ tree: "claimed" }));
		assert.deepEqual([trouble?.step, trouble?.detail.split("\n")[0]], ["branchTaken", BRANCH]);
		assert.equal(on.git(["branch", "--list", BRANCH]), "");
	});

	it("that was deleted on GitHub is still named by the clone, with the command that ends that", async () => {
		on.commitTo(BRANCH, "theirs.txt");
		on.git(["fetch", "-q", "origin"]);
		on.git(["push", "-q", "origin", `:${BRANCH}`], join(on.folder, "author"));
		const trouble = await start(aRun({ tree: "claimed" }));
		assert.equal(trouble?.step, "branchTaken");
		assert.match(trouble?.detail ?? "", /branch -dr/);
		asAPerson(trouble!);
		assert.equal(await start(aRun()), undefined);
	});

	it("that is taken here or on GitHub gives a fresh start the next free name, and stays as it is", async () => {
		on.git(["branch", BRANCH]);
		on.commitTo(`${BRANCH}-2`, "theirs.txt");
		on.git(["branch", `${BRANCH}-4`]);
		const refs = () => on.git(["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"]).split("\n");
		const before = refs();
		const run = aRun();
		assert.equal(await start(run), undefined);
		assert.equal(run.branch, `${BRANCH}-3`);
		assert.equal(head(run.worktree), `${BRANCH}-3`);
		assert.deepEqual(
			refs().filter((ref) => !ref.startsWith(`refs/heads/${BRANCH}-3 `)),
			before,
		);
		// Started again, it goes on there.
		assert.equal(await start(run), undefined);
		on.git(["worktree", "remove", run.worktree]);
		for (const at of [3, 5, 6, 7, 8, 9]) on.git(["branch", "-f", `${BRANCH}-${at}`]);
		const trouble = await start(aRun());
		assert.deepEqual([trouble?.step, trouble?.detail], ["branchTaken", BRANCH], "after nine it is a person's turn");
	});
});

it("a folder that is no longer the run's when its setup is over gets no agent", async () => {
	const run = aRun({ script: "git checkout -q -b elsewhere" });
	const trouble = await start(run);
	assert.equal(trouble?.step, "folderTaken");
	assert.match(trouble?.detail ?? "", /refs\/heads\/elsewhere/);
	assert.equal(run.tree, "made");
});

it("a worktree deleted by hand while git held it locked names what clears that too", async () => {
	const run = aRun();
	await start(run);
	on.git(["worktree", "lock", run.worktree]);
	rmSync(run.worktree, { recursive: true });
	const trouble = await start(run);
	assert.equal(trouble?.step, "unregistered");
	asAPerson(trouble!);
	assert.equal(await start(run), undefined);
});

it("a worktree deleted by hand fails with the way to clear it, and is made again after that", async () => {
	const run = aRun();
	await start(run);
	run.worked = true;
	on.git(["commit", "-q", "--allow-empty", "-m", "half of it"], run.worktree);
	rmSync(run.worktree, { recursive: true });
	const trouble = await start(run);
	assert.equal(trouble?.step, "unregistered");
	assert.match(trouble?.detail ?? "", /worktree prune/);
	asAPerson(trouble!);
	assert.equal(await start(run), undefined);
	assert.equal(on.git(["log", "-1", "--format=%s"], run.worktree), "half of it");
});

it("runs these git commands and no others: none of them takes anything away", async () => {
	const run = aRun();
	await start(run);
	await start(run);
	on.git(["worktree", "remove", run.worktree]);
	await start(run);
	run.worked = true;
	on.git(["push", "-q", "origin", BRANCH], run.worktree);
	on.git(["worktree", "remove", run.worktree]);
	await start(run);
	on.git(["worktree", "remove", run.worktree]);
	on.git(["branch", "-D", BRANCH]);
	await start(run);
	const kinds = machines.ran.map(({ argv }) =>
		(argv[1] === "-c" ? argv.slice(3) : argv.slice(1)).slice(0, 2).join(" "),
	);
	assert.deepEqual([...new Set(kinds)].sort(), [
		"fetch --no-prune",
		"merge-base --is-ancestor",
		"rev-parse --path-format=absolute",
		"rev-parse --verify",
		"symbolic-ref --quiet",
		"worktree add",
	]);
	const words = new Set(machines.ran.flatMap(({ argv }) => argv.filter((word) => /^[a-z-]+$/.test(word))));
	for (const word of [
		"reset",
		"clean",
		"remove",
		"prune",
		"gc",
		"rm",
		"checkout",
		"-f",
		"--force",
		"-D",
		"-d",
		"-B",
	]) {
		assert.equal(words.has(word), false, word);
	}
});

it("a step that runs out of time says so", async () => {
	const answers = (late: string): Commands => ({
		run: async (argv, { cwd }): Promise<Ran> => {
			if (argv.includes(late)) return { code: "late", said: "so far\n" };
			// The clone, and no branch but the base; the folders around it are no repository.
			if (cwd === "/") return { code: 128, said: "fatal: not a git repository" };
			if (argv.includes("--git-common-dir")) return { code: 0, said: "/app/.git\n" };
			if (argv.includes("--show-toplevel")) return { code: 0, said: "/app\n" };
			const missing = argv.includes("--verify") && !argv.at(-1)!.startsWith("refs/remotes/origin/main");
			return { code: missing ? 1 : 0, said: "" };
		},
		look: async () => "nothing",
		stamps: async () => [],
	});
	const marks: string[] = [];
	const make = (late: string, script = "") =>
		makeWorktree(
			{
				issue: 1,
				place: {
					base: "main",
					branch: BRANCH,
					machine: MAC,
					repository: "/app",
					worktree: "/wt/1",
					tree: "none",
					worked: false,
				},
				script,
				commands: answers(late),
				claim: async () => undefined,
				mark: async (to) => void marks.push(to),
				fetches: new Turns(),
				pauseMs: 1,
				ended: BACKGROUND_CONTEXT,
			},
			BACKGROUND_CONTEXT,
		);
	assert.deepEqual(await make("add"), { step: "worktree", detail: "so far\n(stopped: out of time)" });
	assert.equal((await make("sh", "sleep 1000"))?.step, "setupSlow");
	assert.deepEqual(marks, ["made"]);
});
