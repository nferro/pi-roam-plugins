// What the tests of clean-up stand on: the stage of the reviews' tests, a repository that ignores what a real one does, a worktree
// full of what builds leave, and a look at everything that must survive.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import type { Loss, Run } from "../contract.ts";
import type { FakeMachines } from "./fake-machines.ts";
import { type Board, ReviewStage } from "./review-stage.ts";

/** What the repository ignores. */
export const IGNORED = [
	".tmp/",
	"app/Vendor/*.xcframework",
	"app/build-*/",
	"*.xcodeproj/",
	"__pycache__/",
	".DS_Store",
	"build-notes",
	"ledger.csv",
	"secret/",
];

/** What issue 1300's worktree has that git ignores: two links into the clone, and build output. */
const BUILT = [
	".tmp/gate/unit.log",
	"app/build-int/a.o",
	"app/build-screens/deep/er/b.o",
	"app/build-unit/c.o",
	"app/Example.xcodeproj/project.pbxproj",
	"scripts/__pycache__/gate.pyc",
	".DS_Store",
];
const LINKED = ["GhosttyKit.xcframework", "TailscaleKit.xcframework"];

export class CleanStage extends ReviewStage {
	readonly #now = Date.now;

	/** Has `ms` pass at once, for the rest of the test: a clock never goes back. */
	pass(ms: number): void {
		const before = Date.now;
		Date.now = () => before() + ms;
	}

	override async close(): Promise<void> {
		await super.close();
		Date.now = this.#now;
	}

	override async open(): Promise<void> {
		this.on.commitTo("main", ".gitignore", `${IGNORED.join("\n")}\n`);
		const kits = join(this.on.repository, "app", "Vendor");
		for (const kit of LINKED) {
			put(join(kits, kit, "BUILD_ID"), kit);
			put(join(kits, kit, "Headers", "deep", "kit.h"), "// built for an hour\n");
		}
		await super.open();
	}

	/** Has an agent build `issue` and report pull request `number`, and that reviewed; both sessions are at rest. */
	async reviewedPull(ref: Board, issue: number, number: number, ctx: Ctx<PiRoamPrincipal>) {
		const { run, its, commit } = await this.opened(ref, issue, number, ctx);
		const reviewer = await this.reviewer(ref, number, ctx);
		await this.reviewed(reviewer.session, number, commit);
		await this.review(ref, number, "reviewed", ctx);
		return { run, its, commit, reviewer };
	}

	/** Puts into a worktree what a setup and builds leave there. */
	fill(worktree: string): void {
		for (const file of BUILT) put(join(worktree, file), file);
		mkdirSync(join(worktree, "app", "Vendor"), { recursive: true });
		for (const kit of LINKED) {
			symlinkSync(join(this.on.repository, "app", "Vendor", kit), join(worktree, "app", "Vendor", kit));
		}
	}

	/** Makes a repository at `path`, with a commit that is nowhere else. */
	repo(path: string, ...how: string[]): void {
		mkdirSync(path, { recursive: true });
		this.on.git(["init", "-q", ...how], path);
		if (how.includes("--bare")) return;
		writeFileSync(join(path, "work.txt"), "nowhere else\n");
		this.on.git(["add", "work.txt"], path);
		this.on.git(["commit", "-q", "-m", "only here"], path);
	}

	/** Puts package `name` into build folder `build` as Xcode downloads one; answers its `SourcePackages`. */
	download(build: string, name: string, hash = "1a2b3c4d"): string {
		const packages = join(build, "SourcePackages");
		this.repo(join(packages, "checkouts", name));
		this.repo(join(packages, "repositories", `${name}-${hash}`), "--bare");
		writeFileSync(join(packages, "workspace-state.json"), "{}");
		return packages;
	}

	/** Every file below the test's folder, and every branch and worktree of the clone. */
	all() {
		return {
			files: this.on.bytes(this.on.folder),
			branches: this.#ask("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/stash"),
			worktrees: this.#ask("worktree", "list", "--porcelain"),
		};
	}

	/** The same, without what is `run`'s own. */
	world({ worktree, branch }: Run) {
		const { files, branches, worktrees } = this.all();
		return {
			files: Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith(`${worktree}/`))),
			branches: branches.filter((one) => !one.startsWith(`refs/heads/${branch} `)),
			worktrees: worktrees
				.join("\n")
				.split("\n\n")
				.filter((one) => !one.startsWith(`worktree ${worktree}\n`)),
		};
	}

	/** The newest commit of pull request `number`. */
	head(number: number): string {
		return this.repository.pulls.find((one) => one.number === number)!.headRefOid;
	}

	#ask(...args: string[]): string[] {
		try {
			return this.on.git(args).split("\n");
		} catch {
			// A test took the clone away.
			return [];
		}
	}
}

/** What a press on Throw away carries of what a person was shown. */
export const pressOn = ({ commit, print, at }: Loss, issue = 1, orphan = "") => ({ issue, orphan, commit, print, at });

/** Every command that deletes, without the settings before it. */
export function deleting({ ran }: FakeMachines): string[][] {
	return ran.flatMap(({ argv }) => {
		const at = argv.findIndex((word, index) => word === "worktree" || (word === "branch" && index > 0));
		const words = argv.slice(at);
		return words.includes("remove") || words.includes("-D") ? [words] : [];
	});
}

function put(path: string, words: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, words);
}
