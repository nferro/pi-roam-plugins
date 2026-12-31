// What a run left on a machine, asked of git there: its folder, what is in that and nowhere else, and which of its commits GitHub
// has. Reads only, but for the fetch every other part does as well. Each question is asked so that no setting of the clone hides
// an answer, and an answer nobody here expected counts as a reason to keep (`keep-rules.ts` decides). What git never names, such as
// another repository in a folder, `find` is asked for. Paths come from a repository: they are looked at and shown, and reach a
// command only as arguments of their own that are read as names, in one that changes nothing.
import { createHash } from "node:crypto";
import type { Context, EpochMs } from "@earendil-works/pi-roam/v1";
import type { Loss } from "./contract.ts";
import { endOf, fetchOrigin, type Gits, quoted } from "./git.ts";
import {
	barsOf,
	because,
	type Change,
	type Commits,
	type Folder,
	lossOf,
	type PullOver,
	type Why,
} from "./keep-rules.ts";
import { type Commands, NO_STAMP, type Ran } from "./machine.ts";
import type { Place } from "./remains.ts";
import { isThrowaway, PACKAGES_STATE, packageDownloads, type Repositories } from "./throwaway.ts";
import type { Turns } from "./turns.ts";
import { ABSOLUTE, type CloneAt, type Git, NO_WORKTREE } from "./whose.ts";
import { cutShort, howToUnlist, settled } from "./worktree.ts";

/** Where a run left what it has. */
export type Left = Pick<Place, "machine" | "repository" | "worktree" | "branch" | "worked">;

/** What the looks work with, on one machine and for the people one look is for. */
export type Looking = {
	readonly commands: Commands;
	readonly gits: Gits;
	readonly clone: CloneAt;
	readonly fetches: Turns;
	readonly pauseMs: number;
};

/** Git answered what nobody here expected. */
export class Unsure extends Error {}

/** What a repository may have been told to hide, or to leave out, or to believe of its files without looking. */
export const HIDES_NOTHING = [
	"--no-optional-locks",
	"--no-replace-objects",
	"-c",
	"core.fsmonitor=false",
	"-c",
	"core.untrackedCache=false",
	"-c",
	"core.fileMode=true",
	"-c",
	"core.checkStat=default",
	"-c",
	"core.trustctime=true",
	"-c",
	"core.ignoreCase=false",
];

/** The most entries whose kind is looked up one by one. Those past it count as what they may be at worst. */
const LOOKS_MAX = 50;

/** The most files that would be lost and are gone through one by one. */
const FILES_MAX = 20_000;

/** How many paths one command is given at most. */
const PATHS_AT_ONCE = 100;

/** How long `find` may take, in seconds: it goes through every file, of 4 GB of build output too. */
const FIND = 10 * 60;

const COMMIT = /^[0-9a-f]{40,64}$/;

/** What is at the folder of `left`, and all of it that git alone would delete without a word. */
export async function folderOf(looking: Looking, left: Left, context: Context): Promise<Folder> {
	try {
		return await looked(looking, left, context);
	} catch (error) {
		if (error instanceof Unsure) return { kind: "not", why: because("unsure", error.message) };
		throw error;
	}
}

async function looked(looking: Looking, left: Left, context: Context): Promise<Folder> {
	const { commands, gits, clone, pauseMs } = looking;
	const { repository, worktree, branch } = left;
	const whose = await settled({ place: left, commands, pauseMs }, gits.git, clone, context);
	if (whose.kind === "taken") return { kind: "not", why: because("taken", whose.found) };
	if (whose.kind === "cut") {
		const { step, detail } = cutShort(left, whose);
		return { kind: "not", why: because(step === "halfMade" ? step : "cut", detail) };
	}
	const all = await worktreesOf(gits, repository);
	if (whose.kind === "nothing") return nothingAt(looking, left, all, context);

	const where = line(await gits.git(["rev-parse", ABSOLUTE, "--show-toplevel", "--git-dir"], worktree, "asks"));
	const [top = "", admin = ""] = where.split("\n");
	const commit = line(await gits.git(["rev-parse", "--verify", "HEAD^{commit}"], worktree, "asks"));
	if (!COMMIT.test(commit)) throw new Unsure(commit);
	const [mine, ...more] = all.filter((one) => isSame(one.path, top));
	if (mine === undefined || more.length > 0) throw new Unsure(`git worktree list: ${all.length} without ${top}`);
	const inside = (path: string) => [top, worktree].some((folder) => key(path).startsWith(`${key(folder)}/`));

	const own = await ownOf(looking, worktree, admin, context);
	const { all: indexed, hidden, submodules, filtered } = await indexOf(looking, worktree);
	const swept = await sweep(looking, top, context);
	// The last, so that it is the freshest: whatever comes to be there after it is seen by nobody.
	const { changed, ignored, throwaway } = await statusOf(looking, worktree, context);
	const known = new Set([...hidden, ...changed.map(({ path }) => path)]);
	const altered = await alteredOf(
		looking,
		worktree,
		filtered.filter(({ path }) => !known.has(path)),
	);
	const files = await filesIn(looking, worktree, ignored, context);
	const special = swept.special.filter(
		(path) => !files.includes(path) && !throwaway.some((folder) => path.startsWith(folder)),
	);
	const lost = { changed, hidden: [...hidden, ...altered], ignored: files };
	const count = changed.length + lost.hidden.length + files.length;
	const inner = all.filter(({ path }) => inside(path)).map(({ path }) => path);
	// A worktree of this clone is named as that already.
	const others = [...swept.git.keys()].filter((path) => !inner.some((one) => isSame(one, `${top}/${path}`)));
	const downloads = packageDownloads(swept.git, throwaway, swept.states);
	const repositories = [...others.filter((path) => !downloads.has(path)), ...swept.others].map(
		(path) => `${path === "" ? "." : path}/`,
	);
	const shown = new Set([...lost.hidden, ...changed.map(({ path }) => path)]);
	return {
		kind: "ours",
		commit,
		...lost,
		special,
		stamps: count > FILES_MAX || repositories.length > 0 ? [] : await stampsOf(looking, worktree, lost, context),
		staged: indexed
			.filter(({ path }) => shown.has(path))
			.map(({ mode, oid, stage, path }) => `${mode} ${oid} ${stage} ${path}`),
		tooMany: count > FILES_MAX ? count : 0,
		...own,
		inner,
		usedAt: all.filter((one) => one !== mine && isOn(one, branch)).map(({ path }) => path),
		locked: mine.locked,
		repositories,
		submodules,
		readOnly: swept.closed.map((path) => `${path === "" ? "." : path}/`),
		reopen: `chmod -R u+rwX ${quoted(worktree)}`,
	};
}

/** What is left of a run whose folder is not there. */
async function nothingAt(
	{ commands, gits }: Looking,
	left: Left,
	all: readonly Listed[],
	context: Context,
): Promise<Folder> {
	const { repository, worktree, branch, worked } = left;
	const usedAt: string[] = [];
	for (const one of all) {
		if (!isSame(one.path, worktree) && !isOn(one, branch)) continue;
		// On a drive that isn't connected it is missing as well, so nobody but a person has git forget it.
		if ((await commands.look(one.path, context)) === "nothing") {
			const how = howToUnlist({ repository, worktree: one.path }, one.locked);
			return { kind: "not", why: because("listed", how) };
		}
		usedAt.push(one.path);
	}
	const above = worktree.slice(0, worktree.lastIndexOf("/"));
	if ((await commands.look(above, context)) === "nothing") return { kind: "not", why: because("away", above) };
	const branchAt = await branchCommit(gits.git, repository, branch);
	if (branchAt === "" || worked) return { kind: "gone", branchAt, usedAt };
	// No agent was at work on it, so commits that only this branch has, or its name on GitHub, are someone else's.
	const pushed = await branchCommit(gits.git, repository, `origin/${branch}`, "refs/remotes/");
	const own = line(await gits.git(["rev-list", "--count", branchAt, "--not", "--remotes=origin"], repository, "asks"));
	return { kind: "gone", branchAt: pushed === "" && own === "0" ? branchAt : "", usedAt };
}

/** The commit that branch `branch` is at (`""`: there is none). */
export async function branchCommit(
	git: Git,
	repository: string,
	branch: string,
	where = "refs/heads/",
): Promise<string> {
	const ran = await git(["rev-parse", "--verify", "--quiet", `${where}${branch}^{commit}`], repository, "asks");
	if (ran.code === 1) return "";
	const commit = line(ran);
	if (!COMMIT.test(commit)) throw new Unsure(commit);
	return commit;
}

/** A worktree as git lists it. `branch`: the whole name of its ref (`""`: it is on none). */
type Listed = { readonly path: string; readonly branch: string; readonly locked: boolean };

/** Every worktree of the clone, by its real path. */
async function worktreesOf({ whole }: Gits, repository: string): Promise<readonly Listed[]> {
	const said = entries(await whole(["worktree", "list", "--porcelain", "-z"], repository));
	const all: Listed[] = [];
	let one: Listed | undefined;
	for (const entry of said) {
		// An empty one ends each worktree's.
		const [name = "", value = ""] = [entry.split(" ", 1)[0], entry.slice(entry.indexOf(" ") + 1)];
		if (name === "worktree") {
			one = { path: value, branch: "", locked: false };
			all.push(one);
		} else if (one !== undefined && (name === "branch" || name === "locked")) {
			one = name === "branch" ? { ...one, branch: value } : { ...one, locked: true };
			all[all.length - 1] = one;
		}
	}
	if (all.length === 0) throw new Unsure("git worktree list: nothing");
	return all;
}

/** Whether branch `branch` is checked out in `one`, wherever another also is. */
export async function isUsed(looking: Looking, { repository, branch }: Left): Promise<boolean> {
	return (await worktreesOf(looking.gits, repository)).some((one) => isOn(one, branch));
}

/** On a disk that ignores letter case two names may be one ref. */
function isOn(one: Listed, branch: string): boolean {
	return key(one.branch) === key(`refs/heads/${branch}`);
}

/** Paths and refs as a disk that ignores letter case, and how a letter is composed, has them. */
function key(name: string): string {
	return name.normalize("NFC").toLowerCase();
}

function isSame(one: string, other: string): boolean {
	return key(one) === key(other);
}

/**
 * What git keeps for this worktree alone, in its own folder `admin`, and deletes with it: the names of its `refs`, which may hold
 * commits that are nowhere else, and what is in `modules`, the repositories of submodules it has or once had.
 */
async function ownOf(
	{ gits, commands }: Looking,
	worktree: string,
	admin: string,
	context: Context,
): Promise<{ readonly refs: readonly string[]; readonly modules: readonly string[] }> {
	const ran = await gits.whole(["for-each-ref", "--format=%(refname)", "refs/worktree"], worktree);
	if (ran.code !== 0 || ran.cut === true) throw new Unsure(endOf(ran));
	// One that is broken is only warned of.
	if (ran.warned !== undefined && ran.warned.trim() !== "") throw new Unsure(ran.warned.trim());
	const refs = ran.said.split("\n").filter((ref) => ref !== "");
	const folder = `${admin}/modules`;
	const found = await commands.look(folder, context);
	if (found === "nothing") return { refs, modules: [] };
	if (found !== "folder") return { refs, modules: [`a ${found}`] };
	const how = { cwd: worktree, env: { LC_ALL: "C" }, seconds: FIND, whole: true };
	const paths = entries(await commands.run(["find", "--", folder, "-print0"], how, context));
	const names = paths.map((path) => path.slice(folder.length + 1).split("/")[0] ?? "");
	return { refs, modules: [...new Set(names)].filter((name) => name !== "") };
}

/** A file as the index has it: its path, its mode, the name of the bytes in there, and which side of a conflict it is. */
type Indexed = { readonly path: string; readonly mode: string; readonly oid: string; readonly stage: string };

/**
 * The files whose changes git was told to hide; every submodule, as git says nothing of what is in the folder of one that isn't
 * checked out; and the files that a filter changes before git compares them. Those of git-lfs are named by their content already.
 */
async function indexOf(
	{ gits }: Looking,
	worktree: string,
): Promise<{
	readonly all: readonly Indexed[];
	readonly hidden: readonly string[];
	readonly submodules: readonly string[];
	readonly filtered: readonly Indexed[];
}> {
	const read = async (...which: readonly string[]) => {
		const ran = await gits.whole([...HIDES_NOTHING, "ls-files", "-v", "-s", "-z", ...which], worktree);
		return entries(ran).map((entry) => {
			const [, tag, mode, oid, stage, path] = /^(\S) (\d+) (\S+) (\d)\t(.+)$/s.exec(entry) ?? [];
			if (!tag || !mode || !oid || !stage || !path) {
				throw new Unsure(`git ls-files: ${entry.slice(0, 200)}`);
			}
			return { tag, mode, oid, stage, path };
		});
	};
	const all = await read();
	const filtered = await read("--", ":(exclude,attr:!filter)", ":(exclude,attr:filter=lfs)");
	return {
		all,
		// Lower case: assume-unchanged. S: skip-worktree.
		hidden: all.filter(({ tag }) => tag === "S" || tag !== tag.toUpperCase()).map(({ path }) => path),
		submodules: all.filter(({ mode }) => mode === "160000").map(({ path }) => path),
		filtered: filtered.filter(({ mode }) => mode.startsWith("100")),
	};
}

/** Those of `files` whose bytes are not the ones that were committed, though git finds no change in them. */
async function alteredOf({ gits }: Looking, worktree: string, files: readonly Indexed[]): Promise<readonly string[]> {
	const altered: string[] = [];
	for (const some of chunks(files)) {
		const ran = await gits.whole(["hash-object", "--no-filters", "--", ...some.map(({ path }) => path)], worktree);
		if (ran.code !== 0) throw new Unsure(endOf(ran));
		const oids = ran.said.split("\n").slice(0, -1);
		if (oids.length !== some.length) throw new Unsure("git hash-object: an answer is missing");
		altered.push(...some.filter(({ oid }, at) => oids[at] !== oid).map(({ path }) => path));
	}
	return altered;
}

/** What marks a folder as a repository of git, or of another program that keeps commits in the folder itself. */
const OF_GIT = ".git";
const OF_OTHERS = [".hg", ".jj"];
/** What a bare repository of git has beside each other. */
const BARE = ["head", "objects", "refs"];

/**
 * What `find` alone tells of the worktree at `top`, in one go through all of it: the folders that are repositories (`git`, or
 * `others`), those with Xcode's file about its packages (`states`), those that are `closed` to changes, and what is `special`, neither a file, a folder nor a link. All by their paths in
 * it. Every `find` knows only these words, so a path is printed as often as says what it is.
 */
async function sweep(
	{ commands }: Looking,
	top: string,
	context: Context,
): Promise<
	{ readonly git: Repositories } & Readonly<Record<"others" | "states" | "closed" | "special", readonly string[]>>
> {
	const named = [OF_GIT, ...OF_OTHERS, ...BARE, PACKAGES_STATE].flatMap((name, at) => [
		...(at === 0 ? [] : ["-o"]),
		"-iname",
		name,
	]);
	const closed = ["-type", "d", "!", "-perm", "-700"];
	const folder = ["-iname", OF_GIT, "-type", "d"];
	const print = (times: number) => Array.from({ length: times }, () => "-print0");
	const argv = [
		...["find", "--", top],
		...["(", "(", ...named, ")", ...print(1), "-o", "!", "(", ...named, ")", ")"],
		...["(", ...closed, ...print(2), "-o", "!", "(", ...closed, ")", ")"],
		...["(", ...folder, ...print(8), "-o", "!", "(", ...folder, ")", ")"],
		...["!", "-type", "f", "!", "-type", "d", "!", "-type", "l", ...print(4)],
	];
	const ran = await commands.run(argv, { cwd: top, env: { LC_ALL: "C" }, seconds: FIND, whole: true }, context);
	const times = new Map<string, number>();
	for (const path of entries(ran)) {
		if (path !== top && !path.startsWith(`${top}/`)) throw new Unsure(`find: ${path.slice(0, 200)}`);
		const inside = path.slice(top.length + 1);
		times.set(inside, (times.get(inside) ?? 0) + 1);
	}
	/** The folders with a `.git`, and whether that is a folder. */
	const git = new Map<string, boolean>();
	const others = new Set<string>();
	const states = new Set<string>();
	const bare = new Map<string, Set<string>>();
	for (const [path, count] of times) {
		// Its own link to the clone.
		if (count % 2 === 0 || path === ".git") continue;
		const cut = path.lastIndexOf("/");
		const [folder, name] = [path.slice(0, Math.max(cut, 0)), path.slice(cut + 1)];
		const lower = name.toLowerCase();
		if (lower === OF_GIT) git.set(folder, name === OF_GIT && (count & 8) !== 0);
		else if (OF_OTHERS.includes(lower)) others.add(folder);
		else if (lower === PACKAGES_STATE) states.add(folder);
		else bare.set(folder, (bare.get(folder) ?? new Set()).add(lower));
	}
	const isWhole = (folder: string) => bare.get(folder)?.size === BARE.length;
	const found = new Map<string, "folder" | "bare" | "other">();
	for (const [folder, isFolder] of git) {
		const alone = isFolder && isWhole(`${folder}/${OF_GIT}`) && !isWhole(folder);
		found.set(folder, alone ? "folder" : "other");
	}
	for (const folder of bare.keys()) {
		// The folder `.git` itself has them too.
		if (isWhole(folder) && !git.has(folder) && !/(^|\/)\.git$/i.test(folder)) found.set(folder, "bare");
	}
	const having = (bit: number) => [...times].filter(([, count]) => (count & bit) !== 0).map(([path]) => path);
	return { git: found, others: [...others], states: [...states], closed: having(2), special: having(4) };
}

/**
 * What git says of the files: those that are not committed as they are; what it ignores that is not known throwaway, folders as
 * one entry; and the folders that are.
 */
async function statusOf(
	{ gits, commands }: Looking,
	worktree: string,
	context: Context,
): Promise<{
	readonly changed: readonly Change[];
	readonly ignored: readonly string[];
	readonly throwaway: readonly string[];
}> {
	const status = ["status", "--porcelain=v1", "-z", "--no-renames", "--ignore-submodules=none"];
	// `matching`: an ignored folder is one entry, and not every file in it.
	const all = ["--untracked-files=all", "--ignored=matching"];
	const ran = await gits.whole([...HIDES_NOTHING, ...status, ...all], worktree);
	const changed: Change[] = [];
	const unknown: string[] = [];
	const throwaway: string[] = [];
	for (const entry of entries(ran)) {
		const [, code, path] = /^(..) (.+)$/s.exec(entry) ?? [];
		if (code === undefined || path === undefined) throw new Unsure(`git status: ${entry.slice(0, 200)}`);
		if (code !== "!!") changed.push({ code, path });
		else if (!isThrowaway(path)) unknown.push(path);
		else if (path.endsWith("/")) throwaway.push(path);
	}
	// A link goes, what it leads to stays. A folder is none: git names it with a slash.
	const ignored = await pick(unknown, async (path) => {
		return path.endsWith("/") || (await commands.look(`${worktree}/${path}`, context)) !== "link";
	});
	return { changed, ignored, throwaway };
}

/** The files of `ignored`, with every one that is in a folder of it: a person is told of each, whatever it is called. */
async function filesIn(
	{ commands }: Looking,
	worktree: string,
	ignored: readonly string[],
	context: Context,
): Promise<readonly string[]> {
	const files = ignored.filter((path) => !path.endsWith("/"));
	const folders = ignored.filter((path) => path.endsWith("/")).map((path) => `${worktree}/${path.slice(0, -1)}`);
	for (const some of chunks(folders)) {
		const argv = ["find", "--", ...some, "!", "-type", "d", "-print0"];
		const how = { cwd: worktree, env: { LC_ALL: "C" }, seconds: FIND, whole: true };
		for (const path of entries(await commands.run(argv, how, context))) files.push(path.slice(worktree.length + 1));
	}
	return files;
}

/** The stamps of all files that would be lost, in the order they are named. One that is not there, though git named it, is a doubt. */
async function stampsOf(
	{ commands }: Looking,
	worktree: string,
	{ changed, hidden, ignored }: Pick<Extract<Folder, { readonly kind: "ours" }>, "changed" | "hidden" | "ignored">,
	context: Context,
): Promise<readonly string[]> {
	const files = [...changed.map(({ path }) => path), ...ignored, ...hidden];
	const stamps = await commands.stamps(
		files.map((path) => `${worktree}/${path}`),
		context,
	);
	const missing = files.find(
		(_, at) => stamps[at] === NO_STAMP && at < changed.length + ignored.length && !changed[at]?.code.includes("D"),
	);
	if (missing !== undefined) throw new Unsure(`${because("unsure", "", [missing]).names[0]} can't be read`);
	return stamps;
}

function* chunks<T>(all: readonly T[]): Generator<readonly T[]> {
	for (let from = 0; from < all.length; from += PATHS_AT_ONCE) yield all.slice(from, from + PATHS_AT_ONCE);
}

/** Those of `paths` that `is` holds for; past `LOOKS_MAX` it is taken to. */
async function pick(paths: readonly string[], is: (path: string) => Promise<boolean>): Promise<readonly string[]> {
	const picked: string[] = [];
	for (const [at, path] of paths.entries()) if (at >= LOOKS_MAX || (await is(path))) picked.push(path);
	return picked;
}

/**
 * The commits of `commit` that merged pull request `pull` does not have, as GitHub keeps it, also once its branch is gone there.
 * It may fetch, so it is never asked in a turn of `fetches`.
 */
export async function commitsBeside(
	looking: Looking,
	left: Left,
	commit: string,
	pull: PullOver,
	context: Context,
): Promise<Commits> {
	if (commit === "" || commit === pull.head) return { count: 0, names: [] };
	if (!COMMIT.test(pull.head)) return "unknown";
	const { git } = looking.gits;
	const { repository } = left;
	const has = async () => (await git(["cat-file", "-e", `${pull.head}^{commit}`], repository)).code === 0;
	if (!(await has())) {
		const fetched = await bring(looking, left, [`refs/pull/${pull.number}/head`], context);
		if (fetched.code !== 0 || !(await has())) return "unknown";
	}
	return commitsWithout(looking, repository, commit, [pull.head]);
}

/**
 * Which look a person was shown: when it was made (`at`), and at which state of the run (`run`), so that one from before an agent
 * went on in the worktree counts for nothing.
 */
export type Shown = { readonly at: EpochMs; readonly run: string };

/**
 * All that would be lost with what `left` names, for a person who wants it gone, and the `folder` it was found in. Its print names
 * all of it and `shown`, so the same look just before a removal tells whether anything changed since. It fetches, as
 * `commitsBeside` does.
 */
export async function lossAt(
	looking: Looking,
	left: Left,
	shown: Shown,
	context: Context,
): Promise<{ readonly folder: Folder; readonly loss: Loss }> {
	const { worktree, branch } = left;
	const folder = await folderOf(looking, left, context);
	const bars = barsOf(folder);
	const commit = commitOf(folder);
	const { at } = shown;
	const about = { worktree, branch, commit, print: "", at };
	if (bars.length > 0) return { folder, loss: { ...about, lost: [], bars } };
	const commits = await commitsNotPushed(looking, left, commit, context);
	if (commits !== "unknown" && "failed" in commits) {
		return { folder, loss: { ...about, lost: [], bars: [because("unsure", commits.failed)] } };
	}
	const print = printOf(String(at), shown.run, worktree, branch, folder, commits);
	return { folder, loss: { ...about, print, lost: lossOf(folder, commits), bars } };
}

/** The commit that goes with `folder`'s branch (`""`: that has none, or stays, as it is in use elsewhere). */
export function commitOf(folder: Folder): string {
	if (folder.kind === "gone") return folder.branchAt;
	return folder.kind === "ours" && folder.usedAt.length === 0 ? folder.commit : "";
}

/** The commits of `commit` that are on no branch of `origin`, as GitHub has those now. */
async function commitsNotPushed(
	looking: Looking,
	left: Left,
	commit: string,
	context: Context,
): Promise<Commits | { readonly failed: string }> {
	if (commit === "") return { count: 0, names: [] };
	const fetched = await bring(looking, left, [], context);
	if (fetched.code !== 0) return { failed: endOf(fetched) };
	// The clone goes on naming branches that are gone from GitHub.
	const ran = await looking.gits.whole(["ls-remote", "--heads", "origin"], left.repository);
	if (ran.code !== 0) return { failed: endOf(ran) };
	const heads = ran.said.split("\n").flatMap((one) => one.split("\t")[0] || []);
	if (ran.cut === true || heads.some((head) => !COMMIT.test(head))) return "unknown";
	return commitsWithout(looking, left.repository, commit, [...new Set(heads)]);
}

function bring({ gits, clone, fetches, pauseMs }: Looking, left: Left, also: readonly string[], context: Context) {
	const { machine, repository } = left;
	return fetchOrigin(gits.slow, { machine, repository, clone, fetches, pauseMs, also }, context);
}

/** The commits of `commit` that none of `others` has. One of those that the clone lacks is left out, which can only show more. */
async function commitsWithout(
	{ gits: { whole } }: Looking,
	repository: string,
	commit: string,
	others: readonly string[],
): Promise<Commits> {
	const those = ["--ignore-missing", commit, ...others.map((other) => `^${other}`), "--"];
	const counted = await whole(["--no-replace-objects", "rev-list", "--count", ...those], repository);
	const count = counted.code === 0 && /^\d+\n?$/.test(counted.said) ? Number(counted.said) : undefined;
	if (count === undefined) return "unknown";
	if (count === 0) return { count, names: [] };
	const log = ["log", "-z", "-n", "20", "--no-color", "--no-show-signature", "--no-decorate", "--format=%h %s"];
	const named = await whole(["--no-replace-objects", ...log, ...those], repository);
	return { count, names: named.code === 0 ? named.said.split("\0").filter((one) => one !== "") : [] };
}

/** The entries of an answer in which each ends in a NUL. A warning beside it, or an end that is missing, may hide one. */
function entries(ran: Ran): string[] {
	if (ran.code !== 0) throw new Unsure(endOf(ran));
	if (ran.cut === true) throw new Unsure("there are more files than the board can read");
	if (ran.warned !== undefined && ran.warned.trim() !== "") throw new Unsure(ran.warned.trim());
	if (ran.said !== "" && !ran.said.endsWith("\0")) throw new Unsure("the answer was cut short");
	return ran.said.split("\0").slice(0, -1);
}

/** The one line git answered. */
function line(ran: Ran): string {
	if (ran.code !== 0) throw new Unsure(endOf(ran));
	return ran.said.replace(/\n$/, "");
}

/** Names what a look found, all of it and not only what is shown: two looks that found the same have the same print. */
export function printOf(...found: readonly (Folder | Commits | string)[]): string {
	return createHash("sha256").update(JSON.stringify(found)).digest("hex");
}

/**
 * What keeps `folder` once its removal was begun: files that are no worktree any more are what one that was cut short leaves,
 * named with what a person can run.
 */
export async function whyHalfway(
	{ gits }: Looking,
	folder: Extract<Folder, { readonly kind: "not" }>,
	{ repository, worktree, branch }: Left,
): Promise<Why> {
	if (folder.why.kind !== "taken" || folder.why.detail !== NO_WORKTREE) return folder.why;
	const isListed = (await worktreesOf(gits, repository)).some(
		(one) => isSame(one.path, worktree) || isOn(one, branch),
	);
	const commands = [
		// What git could not delete a person can't either, while its folder is closed.
		`chmod -R u+rwX ${quoted(worktree)}`,
		`rm -r ${quoted(worktree)}`,
		...(isListed ? [`git -C ${quoted(repository)} worktree remove ${quoted(worktree)}`] : []),
	];
	return because("broken", [worktree, ...commands].join("\n"));
}
