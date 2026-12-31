// Merging on the server, over a fake GitHub that keeps every write: nothing but a person's press merges, a press merges at most
// once, only the commit and branch it was made for, and only while all that must hold still does, whatever the page believed.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	type Context,
	type Ctx,
	type PiRoamPrincipal,
	type SessionId,
	until,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { refused, within } from "@earendil-works/pi-roam/v1/testing";
import { CodingStore } from "../coding-store.ts";
import type { Merge, MergePress } from "../contract.ts";
import { GitHubFailed } from "../github.ts";
import { commitOf } from "./fake-github.ts";
import { aWhile, type Board, blocking, eventually, ReviewStage } from "./review-stage.ts";

let s: ReviewStage;
beforeEach(async () => {
	s = new ReviewStage();
	await s.open();
	s.pull(9, {});
});
afterEach(() => s.close());

const PRESS: MergePress = {
	pull: 9,
	head: commitOf(9),
	base: "main",
	against: ["unreviewed"],
	skipped: [],
	review: null,
};
const SKIPPED = { name: "unit", id: 1, conclusion: "SKIPPED" };
const merges = () => s.repository.writes.filter(({ name }) => name === "mergePullRequest");

/** Runs `fn` as Ann once the board saw the pull requests as they are. */
const seen = (fn: Parameters<ReviewStage["asAnn"]>[0]) =>
	s.asAnn(async (ref, ctx) => {
		await s.look(ref, ctx);
		await fn(ref, ctx);
	});

/** Waits until the press on `pull` came to nothing, and says why. */
async function why(ref: Board, ctx: Ctx<PiRoamPrincipal>, pull = 9): Promise<Merge> {
	const of = (all: readonly Merge[]) => all.find((one) => one.pull === pull);
	return of(await until(ref.merges!, (all) => of(all)?.stage === "refused", within("a refusal", ctx)))!;
}
/** Waits until the board let go of a merged pull request. */
const merged = async (ref: Board, ctx: Ctx<PiRoamPrincipal>, pull = 9) => {
	await until(ref.snapshot!, (now) => !now!.pulls.some(({ number }) => number === pull), within("the merge", ctx));
	await until(ref.merges!, (all) => !all.some((one) => one.pull === pull), within("its end", ctx));
};

/** Does `change` once the press is stored, before GitHub is asked for the last time. */
function between(change: (context: Context) => void | Promise<void>): void {
	s.repository.reading = async (context) => {
		s.repository.reading = async () => {};
		await change(context);
	};
}

it("merges what a person pressed, once, with a merge commit of that very commit, and looks at GitHub at once", () =>
	seen(async (ref, ctx) => {
		const answers: string[] = [];
		s.repository.asked = (query) => answers.push(query);
		await aWhile();
		assert.deepEqual(merges(), [], "never by itself");
		await ref.mergePull!(PRESS, ctx);
		await merged(ref, ctx);
		assert.deepEqual(merges(), [{ name: "mergePullRequest", variables: { pull: "pull:9", head: commitOf(9) } }]);
		const [mutation] = answers.filter((query) => query.startsWith("mutation"));
		assert.match(mutation!, /mergeMethod: MERGE\b/);
		assert.match(mutation!, /expectedHeadOid: \$head/);
		await aWhile();
		assert.equal(s.repository.writes.length, 1, "no branch deleted, no comment");
	}));

describe("a press is refused at once", () => {
	for (const [what, more, message] of [
		["a draft", { draft: true }, "mergeProblem_draft"],
		["on hold", { title: "Wait (hold)" }, "mergeProblem_held"],
		["with conflicts", { mergeable: "CONFLICTING", mergeState: "DIRTY" }, "mergeProblem_conflict"],
		["with a check running", { checks: "PENDING", mergeState: "BLOCKED" }, "mergeProblem_running"],
		["with a failed check", { checks: "FAILURE", mergeState: "UNSTABLE" }, "mergeProblem_checks"],
		["with more checks than one can tell of", { moreChecks: true }, "mergeProblem_unclear"],
		["whose skipped checks were not shown", { runs: [SKIPPED] }, "mergeProblem_changed"],
		["that a rule of its branch blocks", { mergeState: "BLOCKED" }, "mergeProblem_blocked"],
		["that is behind its base", { mergeState: "BEHIND" }, "mergeProblem_behind"],
		["that GitHub calls unstable without a check", { mergeState: "UNSTABLE", checks: null }, "mergeProblem_unstable"],
		["in a state nobody here knows", { mergeState: "ON_FIRE" }, "mergeProblem_blocked"],
		["at another commit", { commit: commitOf(10) }, "mergeProblem_moved"],
		["into another branch", { base: "epic" }, "mergeProblem_base"],
		["where no checks ran, which the person was not told", { checks: null }, "mergeProblem_changed"],
	] as const) {
		it(`on a pull request ${what}`, () => {
			s.pull(9, more);
			return seen(async (ref, ctx) => {
				await refused(ref.mergePull!(PRESS, ctx), "forbidden", message);
				assert.deepEqual(ref.merges!.value, []);
			});
		});
	}

	it("on one that is not there, not reviewed without a word of it, or into a frozen branch", () =>
		seen(async (ref, ctx) => {
			await refused(ref.mergePull!({ ...PRESS, pull: 8 }, ctx), "forbidden", "noSuchPull");
			await refused(ref.mergePull!({ ...PRESS, against: [] }, ctx), "forbidden", "mergeProblem_changed");
			await refused(ref.mergePull!({ ...PRESS, head: "main" }, ctx), "invalid");
			await ref.setFrozen!({ frozen: true }, ctx);
			await refused(ref.mergePull!(PRESS, ctx), "forbidden", "mergeProblem_frozen");
			await ref.setFrozen!({ frozen: false }, ctx);
			await ref.mergePull!(PRESS, ctx);
			await merged(ref, ctx);
		}));
});

describe("just before the merge the server looks again, and refuses", () => {
	for (const [what, more, problem] of [
		["a head that moved", { headRefOid: commitOf(10) }, "moved"],
		["another base", { baseRefName: "epic" }, "base"],
		["one that closed", { state: "CLOSED" }, "closed"],
		["one that became a draft", { isDraft: true }, "draft"],
		["one put on hold", { title: "Wait (hold)" }, "held"],
		["a conflict", { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }, "conflict"],
		["a rule that blocks it", { mergeStateStatus: "BLOCKED" }, "blocked"],
		["a base that moved on", { mergeStateStatus: "BEHIND" }, "behind"],
	] as const) {
		it(what, () =>
			seen(async (ref, ctx) => {
				between(() => s.change(9, more));
				await ref.mergePull!(PRESS, ctx);
				const { problem: said, head } = await why(ref, ctx);
				assert.deepEqual([said, head], [problem, commitOf(9)]);
				await aWhile();
				assert.deepEqual(merges(), []);
			}),
		);
	}

	for (const [checks, problem] of [
		["PENDING", "running"],
		["EXPECTED", "running"],
		["ERROR", "checks"],
		["FAILURE", "checks"],
		// The person was not told that there are none.
		[null, "changed"],
	] as const) {
		it(`checks that are ${checks ?? "gone"}, also where GitHub would let it pass`, () =>
			seen(async (ref, ctx) => {
				between(() => s.pull(9, { checks }));
				await ref.mergePull!(PRESS, ctx);
				assert.equal((await why(ref, ctx)).problem, problem);
				assert.deepEqual(merges(), []);
			}));
	}

	it("a freeze set in between", () =>
		seen(async (ref, ctx) => {
			between(async () => void (await ref.setFrozen!({ frozen: true }, ctx)));
			await ref.mergePull!(PRESS, ctx);
			assert.equal((await why(ref, ctx)).problem, "frozen");
			assert.deepEqual(merges(), []);
		}));

	it("a person whose right was taken back in between", () =>
		seen(async (ref, ctx) => {
			s.desk.beforeMayMerge = async () => void s.desk.barred.add(s.ann.person);
			await ref.mergePull!(PRESS, ctx);
			assert.equal((await why(ref, ctx)).problem, "person");
			assert.deepEqual(merges(), []);
		}));

	it("or while GitHub still worked out whether it can be merged", () => {
		s.pull(9, { mergeable: "UNKNOWN", mergeState: "UNKNOWN" });
		return seen(async (ref, ctx) => {
			between(() => {
				s.desk.barred.add(s.ann.person);
				s.pull(9, { mergeable: "UNKNOWN", mergeState: "UNKNOWN" });
			});
			await ref.mergePull!(PRESS, ctx);
			assert.equal((await why(ref, ctx)).problem, "person");
			assert.deepEqual(merges(), []);
		});
	});

	it("a review that came in between, whatever it found", () =>
		s.coding(async (ref, ctx) => {
			for (const number of [9, 10]) {
				s.on.commitTo(`b${number}`, `${number}.txt`);
				s.pull(number, { commit: s.on.pull(number, `b${number}`) });
			}
			await s.look(ref, ctx);
			for (const pull of [9, 10]) await ref.reviewPull!({ pull }, ctx);
			for (const [pull, findings] of [
				[9, [blocking]],
				[10, []],
			] as const) {
				const reviewer = await s.reviewer(ref, pull, ctx);
				const { headRefOid: head } = s.repository.pulls.find(({ number }) => number === pull)!;
				between(() => s.reviewed(reviewer.session, pull, head, findings));
				await ref.mergePull!(s.press(ref, pull), ctx);
				assert.equal((await why(ref, ctx, pull)).problem, "changed");
			}
			assert.deepEqual(merges(), []);
			await s.review(ref, 10, "reviewed", ctx);
			await ref.mergePull!(s.press(ref, 10), ctx);
			await merged(ref, ctx, 10);
			assert.equal(merges().length, 1);
		}));

	it("a press that is too old by now", () =>
		seen(async (ref, ctx) => {
			const real = Date.now;
			try {
				between(() => {
					Date.now = () => real() + 11 * 60_000;
				});
				await ref.mergePull!(PRESS, ctx);
				assert.equal((await why(ref, ctx)).problem, "late");
			} finally {
				Date.now = real;
			}
			assert.deepEqual(merges(), []);
		}));

	it("what GitHub can't be asked about", () =>
		seen(async (ref, ctx) => {
			between(() => {
				throw new GitHubFailed("limited", "slow down");
			});
			await ref.mergePull!(PRESS, ctx);
			assert.equal((await why(ref, ctx)).problem, "limited");
			assert.deepEqual(merges(), []);
			// Pressed again it goes through.
			await ref.mergePull!(PRESS, ctx);
			await merged(ref, ctx);
		}));

	it("a board that names another repository meanwhile", () =>
		seen(async (ref, ctx) => {
			between(async () => void (await ref.setRepo!({ repo: "acme/site" }, ctx)));
			await ref.mergePull!(PRESS, ctx);
			await until(ref.repo!, (now) => now === "acme/site", within("the other repository", ctx));
			await aWhile();
			assert.deepEqual([merges(), ref.merges!.value], [[], []]);
		}));
});

describe("while GitHub works out whether it can be merged", () => {
	it("a press waits, and is carried out once it can", () => {
		s.pull(9, { mergeable: "UNKNOWN", mergeState: "UNKNOWN" });
		return seen(async (ref, ctx) => {
			let asked = 0;
			s.repository.reading = async () => {
				asked += 1;
				if (asked === 3) s.pull(9, {});
			};
			await ref.mergePull!(PRESS, ctx);
			await merged(ref, ctx);
			assert.equal(merges().length, 1);
		});
	});

	it("and is refused when that takes too long", () => {
		s.pull(9, { mergeable: "UNKNOWN", mergeState: "UNKNOWN" });
		return seen(async (ref, ctx) => {
			await ref.mergePull!(PRESS, ctx);
			assert.equal((await why(ref, ctx)).problem, "unknown");
			assert.deepEqual(merges(), []);
		});
	});
});

describe("GitHub is asked to merge once for one press", () => {
	it("also when its answer is lost: whether it merged is asked, not tried", () =>
		seen(async (ref, ctx) => {
			let sent = 0;
			s.repository.answered = async ({ name }) => {
				if (name !== "mergePullRequest") return;
				sent += 1;
				throw new GitHubFailed("failed", "gh failed (stopped)");
			};
			await ref.mergePull!(PRESS, ctx);
			await merged(ref, ctx);
			assert.equal(sent, 1);
		}));

	it("and a request that never arrived is not sent again", () =>
		seen(async (ref, ctx) => {
			let sent = 0;
			s.repository.before = async () => {
				sent += 1;
				throw new GitHubFailed("failed", "gh failed (stopped)");
			};
			await ref.mergePull!(PRESS, ctx);
			assert.equal((await why(ref, ctx)).problem, "noAnswer");
			await aWhile();
			assert.equal(sent, 1);
			s.repository.before = async () => {};
			await ref.mergePull!(PRESS, ctx);
			await merged(ref, ctx);
			assert.equal(merges().length, 1);
		}));

	it("and what GitHub says to a refusal is shown in its words", () =>
		seen(async (ref, ctx) => {
			s.repository.before = async () => {
				throw new GitHubFailed("failed", "gh failed (1)", "Merge commits are not allowed on this repository.");
			};
			await ref.mergePull!(PRESS, ctx);
			const { problem, detail } = await why(ref, ctx);
			assert.deepEqual([problem, detail], ["refused", "Merge commits are not allowed on this repository."]);
			s.repository.before = async () => {
				throw new GitHubFailed("denied", "gh failed (1)", "ann does not have the correct permissions");
			};
			await ref.mergePull!(PRESS, ctx);
			await until(ref.merges!, ([one]) => one?.problem === "denied", within("no right", ctx));
		}));

	it("and a head that moves after the last look is caught by the commit GitHub is given", () =>
		seen(async (ref, ctx) => {
			s.repository.before = async () => s.change(9, { headRefOid: commitOf(10) });
			await ref.mergePull!(PRESS, ctx);
			assert.equal((await why(ref, ctx)).problem, "moved");
			assert.equal(s.repository.pulls.find(({ number }) => number === 9)?.state, "OPEN");
		}));

	it("and a second press meanwhile is refused", () =>
		seen(async (ref, ctx) => {
			const { promise, resolve } = Promise.withResolvers<void>();
			between(() => promise);
			await ref.mergePull!(PRESS, ctx);
			await refused(ref.mergePull!(PRESS, ctx), "forbidden", "mergeUnderWay");
			resolve();
			await merged(ref, ctx);
			assert.equal(merges().length, 1);
		}));
});

it("merges nothing GitHub calls unstable, nor what it counts differently, but one whose cancelled check a later one replaced", () => {
	const runs = [
		{ name: "unit", id: 1, run: 1, conclusion: "CANCELLED" },
		{ name: "unit", id: 2, run: 2, conclusion: "SUCCESS" },
	];
	s.pull(9, { mergeState: "UNSTABLE", runs });
	return seen(async (ref, ctx) => {
		await refused(ref.mergePull!(PRESS, ctx), "forbidden", "mergeProblem_unstable");
		s.pull(9, { checks: "FAILURE", runs });
		await s.look(ref, ctx);
		await refused(ref.mergePull!(PRESS, ctx), "forbidden", "mergeProblem_unclear");
		s.pull(9, { runs });
		await s.look(ref, ctx);
		between(() => s.pull(9, { mergeState: "UNSTABLE", runs }));
		await ref.mergePull!(PRESS, ctx);
		assert.equal((await why(ref, ctx)).problem, "unstable");
		s.pull(9, { runs });
		await s.look(ref, ctx);
		await ref.mergePull!(PRESS, ctx);
		await merged(ref, ctx);
		assert.equal(merges().length, 1);
	});
});

it("merges with skipped checks that the person was told of", () => {
	s.pull(9, { runs: [SKIPPED] });
	return seen(async (ref, ctx) => {
		assert.deepEqual(s.press(ref, 9).skipped, ["unit"]);
		await ref.mergePull!({ ...PRESS, skipped: ["unit"] }, ctx);
		await merged(ref, ctx);
	});
});

it("merges one at a time, in the order they were pressed, each looked at after the one before", () => {
	for (const number of [7, 8]) s.pull(number, {});
	return seen(async (ref, ctx) => {
		let at = 0;
		s.repository.before = async () => {
			at += 1;
			assert.equal(at, 1);
			await aWhile();
			at -= 1;
			// The first one merged makes the next conflict.
			s.change(7, { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" });
		};
		for (const pull of [9, 7, 8]) await ref.mergePull!({ ...PRESS, pull, head: commitOf(pull) }, ctx);
		await merged(ref, ctx, 8);
		assert.deepEqual(
			merges().map(({ variables }) => variables.pull),
			["pull:9", "pull:8"],
		);
		assert.equal((await why(ref, ctx, 7)).problem, "conflict");
	});
});

describe("a restart", () => {
	/** GitHub never answers, and the request ends with the server. */
	const hangs = async (context: Context) => {
		await untilAborted(context);
		throw new Error("the server ends");
	};

	it("before anything was sent goes on with the press", async () => {
		const { promise: reading, resolve } = Promise.withResolvers<void>();
		await seen(async (ref, ctx) => {
			between((context) => {
				resolve();
				return hangs(context);
			});
			await ref.mergePull!(PRESS, ctx);
			await reading;
		});
		await s.k.reload();
		await s.asAnn((ref, ctx) => merged(ref, ctx));
		assert.equal(merges().length, 1);
	});

	it("after that never sends it again, whether or not GitHub got it", async () => {
		for (const arrives of [true, false]) {
			const { promise: sending, resolve } = Promise.withResolvers<void>();
			const hang = (_write: unknown, context: Context) => {
				resolve();
				return hangs(context);
			};
			if (arrives) s.repository.answered = hang;
			else s.repository.before = hang;
			const pull = arrives ? 9 : 8;
			s.pull(pull, {});
			await seen(async (ref, ctx) => void (await ref.mergePull!({ ...PRESS, pull, head: commitOf(pull) }, ctx)));
			await sending;
			s.repository.answered = async () => {};
			s.repository.before = async () => {};
			await s.k.reload();
			await s.asAnn(async (ref, ctx) => {
				if (arrives) await merged(ref, ctx);
				else assert.equal((await why(ref, ctx, 8)).problem, "noAnswer");
			});
			assert.equal(merges().length, 1, "the first one alone arrived");
		}
	});

	it("asks until GitHub answers what became of it", async () => {
		const { promise: sending, resolve } = Promise.withResolvers<void>();
		s.repository.answered = async () => {
			s.repository.reading = async () => {
				resolve();
				throw new GitHubFailed("failed", "no network");
			};
			throw new GitHubFailed("failed", "no network");
		};
		await seen(async (ref, ctx) => void (await ref.mergePull!(PRESS, ctx)));
		await sending;
		s.repository.reading = async () => {};
		await s.k.reload();
		await s.asAnn((ref, ctx) => merged(ref, ctx));
		assert.equal(merges().length, 1);
	});
});

describe("who may merge", () => {
	it("people at Editor alone, whatever an agent's role", async () => {
		const agents = { kind: "worker", session: "setup" as SessionId } as const;
		await s.k.role(s.k.pi, s.board, { kind: "agent", session: agents.session }, "admin");
		const leo = await s.k.person("Leo");
		for (const [role, may] of [
			["viewer", false],
			["participant", false],
			["editor", true],
		] as const) {
			await s.k.role(s.k.pi, s.board, { kind: "person", person: leo.person }, role);
			assert.equal((await s.k.granted(leo, s.k.pi, s.board)).includes("mergePull"), may, role);
		}
		const granted = await s.k.granted(agents, s.k.pi, s.board);
		assert.deepEqual([granted.includes("mergePull"), granted.includes("merges")], [false, true]);
	});

	it("needs neither a project nor a place to work", async () => {
		s.desk.project = null;
		await seen(async (ref, ctx) => {
			await ref.mergePull!(PRESS, ctx);
			await merged(ref, ctx);
		});
	});
});

it("forgets presses with the board", () =>
	seen(async (ref, ctx) => {
		between(() => s.change(9, { isDraft: true }));
		await ref.mergePull!(PRESS, ctx);
		await why(ref, ctx);
		const store = await s.k.host.get(CodingStore, {}, ctx);
		await s.look(ref, ctx);
		assert.equal((await store.presses.all.page({}, 10, ctx)).items.length, 1, "kept while it is open");
		s.change(9, { state: "CLOSED" });
		await s.look(ref, ctx);
		await eventually(() => ref.merges!.value.length === 0, "its end", ctx);
	}));
