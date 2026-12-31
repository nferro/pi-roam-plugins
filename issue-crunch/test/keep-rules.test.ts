// What may go from a machine, by the rules alone: which ignored files are throwaway, every reason to keep, what a print tells
// apart, and the stages of a clean-up. What asks git is tested with a real one (`clean-up.test.ts` and its neighbours).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	advanceCleanUp,
	CLEAN_STAGES,
	type CleanEvent,
	type CleanStage,
	type CleanUp,
	dueAt,
	isAtRest,
	isGoodLook,
	NEW_CLEAN_UP,
} from "../clean-ups.ts";
import { barsOf, because, type Folder, lossOf, type PullOver, pullWhy, whyKeep } from "../keep-rules.ts";
import { printOf } from "../remains-look.ts";
import { isNamedByRun } from "../removal.ts";
import { RUN_STAGES } from "../runs.ts";
import { isThrowaway, packageDownloads } from "../throwaway.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = (1_000 * DAY) as EpochMs;
const NONE = { count: 0, names: [] };
const COMMIT = "a".repeat(40);

type Whole = Extract<Folder, { kind: "ours" }>;
const whole = (more: Partial<Whole> = {}): Whole => ({
	kind: "ours",
	commit: COMMIT,
	changed: [],
	hidden: [],
	ignored: [],
	inner: [],
	usedAt: [],
	locked: false,
	special: [],
	stamps: [],
	staged: [],
	tooMany: 0,
	repositories: [],
	submodules: [],
	refs: [],
	modules: [],
	readOnly: [],
	reopen: "",
	...more,
});
const pull = (more: Partial<PullOver> = {}): PullOver => ({
	number: 50,
	merged: true,
	head: COMMIT,
	branch: "crunch/1-a",
	at: (NOW - 11 * MINUTE) as EpochMs,
	...more,
});

it("which ignored files are throwaway: only build output and caches, by their own name", () => {
	const known = [
		".tmp/",
		"app/build/",
		"app/build-int/",
		"app/build-screens/",
		"app/build-unit/",
		"app/Example.xcodeproj/",
		"DerivedData/",
		"node_modules/",
		"packages/a/dist/",
		"scripts/__pycache__/",
		"a/b.pyc",
		"a/.DS_Store",
	];
	const unknown = [
		"marketing/x-campaign/ledger.csv",
		"marketing/x-campaign/",
		".env",
		"offers/codes.txt",
		"build",
		"build-notes.md",
		"dist",
		"node_modules",
		".tmp",
		"x.xcodeproj",
		".DS_Store/",
		"a.pyc/",
		"Build/",
		"my-build/",
		"rebuild-1/",
		"build/ledger.csv",
		".tmp/notes.txt",
		"",
		"/",
	];
	for (const path of known) assert.equal(isThrowaway(path), true, path);
	for (const path of unknown) assert.equal(isThrowaway(path), false, path);
});

describe("which repositories are packages that Xcode downloads again", () => {
	const ignored = ["build/", "app/build-int/", "DerivedData/", ".tmp/", "node_modules/", "my/dist/"];
	type Kinds = "folder" | "bare" | "other";
	/** The downloads among a checkout and a repository in `packages`, beside what `more` adds or puts in their place. */
	const downloads = (packages: string, more: Readonly<Record<string, Kinds>> = {}, states = [packages]) => {
		const both = { "checkouts/kit": "folder", "repositories/kit-1a2b3c4d": "bare", ...more } as const;
		const all = Object.entries(both).map(([path, kind]) => [`${packages}/${path}`, kind as Kinds] as const);
		return [...packageDownloads(new Map(all), ignored, states)].map((path) => path.slice(packages.length + 1)).sort();
	};
	const PAIR = ["checkouts/kit", "repositories/kit-1a2b3c4d"];

	it("only where it puts them, in an ignored build folder", () => {
		for (const good of ["build", "app/build-int", "DerivedData/Example-abc"]) {
			assert.deepEqual(downloads(`${good}/SourcePackages`), PAIR, good);
		}
		for (const bad of [".tmp", ".tmp/build", "node_modules", "my/dist", "src/build-x", "build/a/b"]) {
			assert.deepEqual(downloads(`${bad}/SourcePackages`), [], bad);
		}
		assert.deepEqual(downloads("build/sourcepackages"), []);
		assert.deepEqual(downloads("SourcePackages"), []);
	});

	it("only a checkout and its bare repository together, one of each, beside Xcode's own file", () => {
		const at = "build/SourcePackages";
		assert.deepEqual(downloads(at, {}, []), []);
		assert.deepEqual(downloads(at, { "checkouts/kit": "other" }), []);
		assert.deepEqual(downloads(at, { "checkouts/kit": "bare" }), []);
		assert.deepEqual(downloads(at, { "repositories/kit-1a2b3c4d": "folder" }), []);
		assert.deepEqual(downloads(at, { "repositories/kit-ffffffff": "bare" }), []);
		assert.deepEqual(downloads(at, { "repositories/kit-ffffffff": "other" }), []);
		// What has no other half changes nothing for those that do.
		const alone = {
			"checkouts/my-work": "folder",
			"repositories/log-1a2b3c4d": "bare",
			"checkouts/kit/Sub": "folder",
			"repositories/kit-1a2b": "bare",
			"repositories/kit-1a2b3c4d5": "bare",
			"repositories/kit-x-1a2b3c4d": "bare",
			"artifacts/kit": "folder",
		} as const;
		assert.deepEqual(downloads(at, alone), PAIR);
	});
});

describe("what keeps a folder", () => {
	const kinds = (folder: Folder, commits: Parameters<typeof whyKeep>[2] = NONE) =>
		whyKeep([], folder, commits, "50").map(({ kind, count }) => [kind, count]);

	it("is nothing only when it is whole, committed, on GitHub, and has nothing unknown in it", () => {
		assert.deepEqual(kinds(whole()), []);
		const change = { code: "??", path: "a" };
		assert.deepEqual(kinds(whole({ changed: [change, change] })), [["changed", 2]]);
		assert.deepEqual(kinds(whole({ hidden: ["a"] })), [["hidden", 1]]);
		assert.deepEqual(kinds(whole({ ignored: ["a"] })), [["ignored", 1]]);
		assert.deepEqual(kinds(whole({ inner: ["/a"] })), [["inner", 1]]);
		assert.deepEqual(kinds(whole({ usedAt: ["/a"] })), [["branchUsed", 1]]);
		assert.deepEqual(kinds(whole({ locked: true })), [["locked", 0]]);
		assert.deepEqual(kinds(whole({ submodules: ["a"] })), [["submodule", 1]]);
		assert.deepEqual(kinds(whole(), "unknown"), [["unknownCommits", 0]]);
		assert.deepEqual(kinds(whole(), { count: 30, names: ["a"] }), [["commits", 30]]);
		assert.deepEqual(kinds({ kind: "not", why: because("unsure", "?") }), [["unsure", 0]]);
		assert.deepEqual(kinds({ kind: "gone", branchAt: COMMIT, usedAt: [] }), [["gone", 0]]);
		assert.deepEqual(kinds({ kind: "gone", branchAt: COMMIT, usedAt: ["/a"] })[0], ["moved", 0]);
	});

	it("keeps it from a person too when git would take others' work along, but not for what they are shown", () => {
		assert.deepEqual(barsOf(whole({ changed: [{ code: " M", path: "a" }], ignored: ["b"], usedAt: ["/c"] })), []);
		for (const more of [
			{ locked: true },
			{ inner: ["/a"] },
			{ submodules: ["a"] },
			{ repositories: ["a/"] },
			{ refs: ["refs/worktree/a"] },
			{ modules: ["a"] },
			{ readOnly: ["a/"] },
			{ tooMany: 20_001 },
		]) {
			assert.equal(barsOf(whole(more)).length, 1, JSON.stringify(more));
		}
	});

	it("is named by the first twenty names, with the whole count", () => {
		const ignored = Array.from({ length: 23 }, (_, at) => `${at}.csv`);
		const [why] = lossOf(whole({ ignored }), NONE);
		assert.deepEqual([why?.count, why?.names.length, why?.names[0]], [23, 20, "0.csv"]);
		assert.deepEqual(because("changed", "", ["a\nb\u202ec\u0000d"]).names, ["a\uFFFDb\uFFFDc\uFFFDd"]);
	});
});

it("what a pull request says: merged for ten minutes, from this very branch, and nothing else will do", () => {
	const why = (one: PullOver | null, reported = 50) =>
		pullWhy({ pull: one, reported, branch: "crunch/1-a" }, NOW).map(({ kind }) => kind);
	assert.deepEqual(why(pull()), []);
	assert.deepEqual(why(pull({ at: (NOW - 10 * MINUTE) as EpochMs })), []);
	assert.deepEqual(why(pull({ at: (NOW - 10 * MINUTE + 1) as EpochMs })), ["soon"]);
	assert.deepEqual(why(pull({ at: (NOW + DAY) as EpochMs })), ["soon"], "a clock that is wrong keeps");
	assert.deepEqual(why(pull({ merged: false })), ["closed"]);
	for (const branch of ["", "crunch/1-a-2", "main"]) assert.deepEqual(why(pull({ branch })), ["otherPull"]);
	assert.deepEqual([why(null), why(null, 0)], [["openPull"], ["unmerged"]]);
});

it("a print tells any two lists apart, also past the names that are shown", () => {
	const many = Array.from({ length: 40 }, (_, at) => ({ code: "??", path: `${at}` }));
	const folders: Folder[] = [
		whole(),
		whole({ commit: "b".repeat(40) }),
		whole({ changed: many }),
		whole({ changed: many.slice(0, 39) }),
		whole({ changed: many.with(39, { code: "??", path: "x" }) }),
		whole({ changed: many.with(39, { code: "A ", path: "39" }) }),
		whole({ hidden: ["a"] }),
		whole({ ignored: ["a"] }),
		whole({ ignored: ["a,b"] }),
		whole({ ignored: ["a", "b"] }),
		whole({ usedAt: ["a"] }),
		whole({ special: ["a"] }),
		whole({ staged: ["100644 a 0 a"] }),
		whole({ ignored: ["a"], stamps: ["file 1 5"] }),
		whole({ ignored: ["a"], stamps: ["file 2 5"] }),
		whole({ ignored: ["a"], stamps: ["file 2 6"] }),
		{ kind: "gone", branchAt: COMMIT, usedAt: [] },
		{ kind: "gone", branchAt: "", usedAt: [] },
	];
	assert.equal(new Set(folders.map((folder) => printOf(folder))).size, folders.length);
	assert.notEqual(printOf(whole(), NONE), printOf(whole(), "unknown"));
	assert.equal(printOf(whole(), NONE), printOf(whole(), NONE));
});

it("only a folder and a branch that a run is called by reach the commands that delete", () => {
	const named = (worktree: string, branch: string) => isNamedByRun({ worktree, branch }, 7);
	assert.equal(named("/wt/7", "crunch/7-fix-the-parser"), true);
	assert.equal(named("/Volumes/Fe Store/wt/7", "crunch/7-2"), true);
	assert.equal(named("/wt/7", "crunch/7"), true);
	for (const worktree of [
		"",
		"/",
		"/7",
		"wt/7",
		"/wt",
		"/wt/",
		"/wt/7/",
		"/wt/17",
		"/wt/../7",
		"/wt/./7",
		"--force",
	]) {
		assert.equal(named(worktree, "crunch/7"), false, worktree);
	}
	for (const branch of [
		"",
		"main",
		"crunch/70",
		"crunch/7/x",
		"crunch/7-X",
		"crunch/7-a b",
		"-D",
		"crunch/7-a\nmain",
	]) {
		assert.equal(named("/wt/7", branch), false, branch);
	}
});

describe("a clean-up", () => {
	const by = ids.person("ann");
	const why = [because("changed", "", ["a"])];
	const press = { commit: COMMIT, print: "p", lookedAt: NOW, at: NOW };
	const at = (stage: CleanStage, more: Partial<CleanUp> = {}): CleanUp => ({
		...NEW_CLEAN_UP,
		stage,
		mark: "m1",
		reported: 50,
		pull: pull(),
		...more,
	});

	it("goes from stage to stage by its events, and ignores every other", () => {
		const events: readonly CleanEvent[] = [
			{ kind: "ask", by, mark: "m2" },
			{ kind: "press", by, mark: "m2", press },
			{ kind: "kept", mark: "m1", why },
			{ kind: "removing", mark: "m1", commit: COMMIT },
			{ kind: "removed", mark: "m1" },
			{ kind: "unbranched", mark: "m1" },
			{ kind: "stuck", mark: "m1", why },
			{ kind: "resumed", mark: "m2" },
		];
		const table = (more: Partial<CleanUp> = {}) =>
			Object.fromEntries(
				CLEAN_STAGES.map((stage) => [
					stage,
					events.map((event) => advanceCleanUp(at(stage, more), event, NOW)?.stage ?? "-").join(" "),
				]),
			);
		// ask press kept removing removed unbranched stuck resumed
		assert.deepEqual(table(), {
			idle: "asked pressed idle removing - - - idle",
			asked: "asked pressed idle removing - - - idle",
			pressed: "- - idle removing - - - idle",
			removing: "- - idle removing branch - removing idle",
			branch: "- - idle - - sessions branch idle",
			sessions: "- - idle - - - sessions idle",
			told: "- - - - - - - -",
		});
		// Once it can't go on by itself, a person may ask again, but press only when it is known what is left.
		const stuck = table({ why });
		assert.equal(stuck.removing, "removing - idle removing branch - removing idle");
		assert.equal(stuck.branch, "branch - idle - - sessions branch idle");
	});

	it("ignores what an older try still does", () => {
		for (const kind of ["removed", "unbranched"] as const) {
			for (const stage of CLEAN_STAGES)
				assert.equal(advanceCleanUp(at(stage), { kind, mark: "m0" }, NOW), undefined);
		}
		assert.equal(advanceCleanUp(at("idle"), { kind: "kept", mark: "m0", why }, NOW), undefined);
		assert.equal(advanceCleanUp(at("pressed"), { kind: "removing", mark: "m0", commit: COMMIT }, NOW), undefined);
	});

	it("deletes no branch on a person's look that another one's press was for", () => {
		const thrown = at("branch", { by: ids.person("leo"), press, commit: COMMIT, why });
		const asked = advanceCleanUp(thrown, { kind: "ask", by, mark: "m2" }, NOW)!;
		assert.deepEqual([asked.commit, asked.press, asked.by], ["", null, by]);
		const own = advanceCleanUp({ ...thrown, by }, { kind: "ask", by, mark: "m2" }, NOW)!;
		assert.deepEqual([own.commit, own.press], [COMMIT, press], "their own press still counts");
		const merged = at("branch", { commit: COMMIT, why });
		assert.equal(advanceCleanUp(merged, { kind: "ask", by, mark: "m2" }, NOW)?.commit, COMMIT);
	});

	it("forgets what was found when its run goes on, or GitHub says something else, but never that it was merged", () => {
		const kept = at("idle", { why, checkedAt: NOW, pull: null });
		const over = advanceCleanUp(kept, { kind: "pull", number: 50, pull: pull() }, NOW)!;
		assert.deepEqual([over.why, over.checkedAt, over.pull], [[], 0, pull()]);
		assert.equal(advanceCleanUp(over, { kind: "pull", number: 50, pull: null }, NOW), undefined);
		const resumed = advanceCleanUp(at("idle", { why }), { kind: "resumed", mark: "m2" }, NOW)!;
		assert.deepEqual([resumed.why, resumed.pull, resumed.reported], [[], null, 50]);
		assert.equal(advanceCleanUp(over, { kind: "reported", reported: 51 }, NOW)?.pull, null);
	});

	it("ignores what GitHub said of another pull request than the one its agent reported last", () => {
		const newer = at("idle", { pull: null, reported: 51 });
		assert.equal(advanceCleanUp(newer, { kind: "pull", number: 50, pull: pull() }, NOW), undefined);
		assert.equal(advanceCleanUp(newer, { kind: "pull", number: 50, pull: null }, NOW), undefined);
	});

	it("remembers that files are missing until it is whole again, whatever is asked in between", () => {
		const cut = advanceCleanUp(at("removing"), { kind: "kept", mark: "m1", why: [because("partly")] }, NOW)!;
		const asked = advanceCleanUp(cut, { kind: "ask", by, mark: "m2" }, NOW)!;
		const resumed = advanceCleanUp(cut, { kind: "resumed", mark: "m2" }, NOW)!;
		assert.deepEqual([cut.cut, asked.cut, resumed.cut], [true, true, true]);
		assert.equal(advanceCleanUp(asked, { kind: "kept", mark: "m2", why }, NOW)?.cut, false);
	});

	it("takes a look for ten minutes, and none from the future", () => {
		assert.deepEqual([isGoodLook(NOW, NOW), isGoodLook(NOW - 10 * MINUTE, NOW)], [true, true]);
		assert.deepEqual([isGoodLook(NOW - 10 * MINUTE - 1, NOW), isGoodLook(NOW + 1, NOW)], [false, false]);
	});

	it("is looked at by the board only when a pull request or an issue is over, and then once a day", () => {
		const checkedAt = NOW;
		assert.equal(dueAt(at("idle", { pull: null }), false), Number.POSITIVE_INFINITY);
		assert.equal(dueAt(at("idle", { pull: null }), true), 0);
		assert.equal(dueAt(at("idle", { pull: null, checkedAt }), true), NOW + DAY);
		assert.equal(dueAt(at("idle"), false), pull().at + 10 * MINUTE);
		assert.equal(dueAt(at("idle", { checkedAt, why }), false), NOW + DAY);
		assert.equal(dueAt(at("idle", { checkedAt, why: [because("machine")] }), false), NOW + 60 * MINUTE);
		assert.equal(dueAt(at("asked", { checkedAt }), false), 0);
		for (const stage of ["pressed", "removing", "branch", "sessions"] as const) {
			assert.equal(dueAt(at(stage, { checkedAt }), false), 0, "at once after a restart");
			assert.equal(dueAt(at(stage, { checkedAt, why }), false), NOW + DAY);
		}
	});

	it("is only of a run in which nothing goes on", () => {
		const rests = RUN_STAGES.filter((stage) => isAtRest({ stage, halt: false }));
		assert.deepEqual(rests, ["pr", "failed", "stalled", "stopped"]);
		for (const stage of RUN_STAGES) assert.equal(isAtRest({ stage, halt: true }), false);
	});
});
