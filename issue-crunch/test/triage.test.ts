// Triage on the server, over a fake GitHub and a fake Pi: from a person's press to sessions, verdicts, the second look and
// what is written to GitHub; who may do what; and that a restart in the middle loses nothing.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	until,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, type PagePerson, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { type BoardId, BoardKind, type Report, type Triaged, TriageReports } from "../contract.ts";
import { issueCrunchServer } from "../facet.ts";
import { GitHubFailed } from "../github.ts";
import { issueCrunchPlugin } from "../plugin.ts";
import { TriageStore } from "../triage-store.ts";
import { commentOf, type OwnFinding } from "../verdicts.ts";
import { FakeDesk, type FakeSession } from "./fake-desk.ts";
import { FakeRepository } from "./fake-github.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPO = "acme/app";

type Board = Reference<typeof BoardKind.contract>;

let k: KindServer<typeof BoardKind>;
let desk: FakeDesk;
let repository: FakeRepository;
let ann: PagePerson;
let board: BoardId;

beforeEach(async () => {
	desk = new FakeDesk();
	repository = new FakeRepository(Array.from({ length: 14 }, (_, at) => ({ number: at + 1 })));
	const server = issueCrunchServer(
		(query, variables, ctx) => repository.github(query, variables, ctx),
		() => desk,
		{ everyMs: 20, settleMs: 0 },
	);
	k = await kindServer({ name: issueCrunchPlugin.name, root: ROOT, server }, BoardKind, context);
	ann = await k.person("Ann");
	board = await k.thingIn(k.pi, "Issues", { repo: REPO });
});
afterEach(() => k.close());

/** Runs `fn` with the board held as Ann, an Editor, once GitHub was read. */
function asAnn(fn: (ref: Board, ctx: Ctx<PiRoamPrincipal>) => Promise<void>): Promise<void> {
	return k.holding(ann, k.pi, board, async (ref, ctx) => {
		await until(ref.snapshot!, (now) => now !== null, within("the first look", ctx));
		await fn(ref, ctx);
	});
}

/** Reports a verdict as `session`'s agents, through what their tool calls. */
function report(session: SessionId, issue: number, more: Partial<Report> = {}, of: BoardId = board): Promise<boolean> {
	const finding: Report = { issue, verdict: "ready", evidence: `src/${issue}.ts:1`, confidence: "high", ...more };
	return k.host.root(async (ctx) => (await ctx.get(TriageReports, { board: of })).report(finding, ctx), context, {
		principal: { kind: "worker", session },
	});
}

/** Waits until issue `issue` stands in triage as `is` says (`undefined`: it is not in triage). */
async function triaged(
	ref: Board,
	issue: number,
	is: (one: Triaged | undefined) => boolean,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Triaged | undefined> {
	const found = (all: readonly Triaged[]) => all.find((one) => one.issue === issue);
	return found(await until(ref.triaged!, (all) => is(found(all)), within(`#${issue} in triage`, ctx)));
}

/** Waits for the `count`th session, told what to do. */
async function session(count: number, ctx: Ctx<PiRoamPrincipal>): Promise<FakeSession> {
	await eventually(() => (desk.sessions[count - 1]?.told.length ?? 0) > 0, `session ${count}`, ctx);
	return desk.sessions[count - 1]!;
}

/** Waits until `check` holds: the fakes tell nobody when they change. */
async function eventually(check: () => boolean, what: string, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const waiting = within(what, ctx);
	while (!check()) {
		if (waiting.abortSignal?.aborted === true) throw waiting.abortSignal.reason;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

describe("sessions", () => {
	it("judges in batches of four, two sessions at a time, and archives each finished one", () =>
		asAnn(async (ref, ctx) => {
			assert.equal(await ref.startTriage!({ issues: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, ctx), 10);
			const first = await session(1, ctx);
			await session(2, ctx);
			// Time enough for a third, were it let.
			await new Promise((resolve) => setTimeout(resolve, 200));
			assert.equal(desk.sessions.length, 2, "two at a time");
			assert.deepEqual(first.model, { provider: "acme", model: "MiniMax-M4", thinking: "high" });
			assert.equal(first.person, ann.person);
			assert.equal(first.armed, false, "write and edit are off before it is told anything");
			assert.match(first.told[0]!.text, /Issues: #1, #2, #3, #4\n/);
			for (const issue of [1, 2, 3, 4]) assert.equal(await report(first.session, issue), true);
			first.standing = "idle";
			const third = await session(3, ctx);
			assert.match(third.told[0]!.text, /Issues: #9, #10\n/);
			assert.equal(first.archived, true);
			assert.deepEqual([first.stopped, desk.sessions[1]!.archived], [false, false]);
			assert.equal((await triaged(ref, 1, (one) => one?.stage === "judged", ctx))?.first?.evidence, "src/1.ts:1");
		}));

	it("takes a verdict only from the session that was given the issue", () =>
		asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1, 2, 3, 4, 5] }, ctx);
			const first = await session(1, ctx);
			const second = await session(2, ctx);
			await refused(report(second.session, 1), "forbidden", "notGiven");
			await refused(report("a-stranger" as SessionId, 1), "forbidden", "notGiven");
			await refused(report(first.session, 1, {}, await k.thingIn(k.pi, "Other")), "forbidden", "notGiven");
			assert.equal(ref.triaged!.value.find(({ issue }) => issue === 1)?.first, null);
			assert.equal(await report(first.session, 1), true);
			// Over: its session may not change its mind any more.
			for (const issue of [2, 3, 4]) await report(first.session, issue);
			first.standing = "idle";
			await eventually(() => first.archived, "its end", ctx);
			// Its batch is taken away a moment after it is archived.
			let over = false;
			while (!over)
				over = await report(first.session, 1)
					.then(() => false)
					.catch(() => true);
			await refused(report(first.session, 1), "forbidden", "notGiven");
		}));

	it("tells a session each issue's epic, and whether the default branch is frozen", async () => {
		repository.issues.set(20, { labels: [], parent: 12, open: true, comments: [] });
		await asAnn(async (ref, ctx) => {
			await ref.refresh!(ctx);
			await until(
				ref.snapshot!,
				(now) => now?.issues.some(({ number }) => number === 20) === true,
				within("the new issue", ctx),
			);
			await ref.startTriage!({ issues: [20] }, ctx);
			const before = (await session(1, ctx)).told[0]!.text;
			assert.match(before, /Issues: #20 \(part of #12\)\n/);
			assert.doesNotMatch(before, /frozen/);
			await ref.setFrozen!({ frozen: true }, ctx);
			await ref.startTriage!({ issues: [1] }, ctx);
			assert.match((await session(2, ctx)).told[0]!.text, /`main` is frozen/);
		});
	});

	it("says what a verdict lacks", () =>
		asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1] }, ctx);
			const { session: only } = await session(1, ctx);
			await refused(report(only, 1, { verdict: "duplicate" }), "invalid");
			await refused(report(only, 1, { verdict: "duplicate", duplicateOf: 1 }), "invalid");
			await refused(report(only, 1, { verdict: "decision" }), "invalid");
			assert.equal(await report(only, 1, { verdict: "decision", question: "Which colour?" }), true);
		}));

	it("gives a failed session's other issues once to the other model, then marks them failed", () =>
		asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1, 2] }, ctx);
			const first = await session(1, ctx);
			await report(first.session, 1);
			first.standing = "failed";
			const second = await session(2, ctx);
			assert.match(second.told[0]!.text, /Issues: #2\n/);
			assert.equal(second.model?.model, "claude-sonnet-5-6");
			second.standing = "failed";
			const failed = await triaged(ref, 2, (one) => one?.stage === "failed", ctx);
			assert.equal(failed?.session, second.session);
			assert.equal(ref.triaged!.value.find(({ issue }) => issue === 1)?.stage, "judged");
			await new Promise((resolve) => setTimeout(resolve, 100));
			assert.equal(desk.sessions.length, 2, "no third try");
			assert.deepEqual([first.archived, second.archived], [false, false], "left for a person to look at");
		}));

	it("reminds a silent session once, then marks its issues stalled", () =>
		asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1, 2] }, ctx);
			const only = await session(1, ctx);
			await report(only.session, 1);
			// Its run ended; the reminder starts another, which ends the same way.
			only.standing = "idle";
			const stalled = await triaged(ref, 2, (one) => one?.stage === "stalled", ctx);
			assert.equal(stalled?.session, only.session);
			assert.equal(only.told.length, 2, "its brief and one reminder");
			assert.match(only.told[1]!.text, /for #2 yet/);
			assert.equal(desk.sessions.length, 1);
		}));

	it("tries the other model when no session can be made, and never tells one it could not disarm", () =>
		asAnn(async (ref, ctx) => {
			desk.disarm = async () => {
				throw new Error("no tools here");
			};
			await ref.startTriage!({ issues: [1] }, ctx);
			await triaged(ref, 1, (one) => one?.stage === "failed", ctx);
			assert.deepEqual(
				desk.sessions.map(({ model, told }) => [model?.model, told.length]),
				[
					["MiniMax-M4", 0],
					["claude-sonnet-5-6", 0],
				],
			);
		}));
});

describe("the second look", () => {
	/** Has issue 1 judged `done` by a first session; answers the session that checks it. */
	async function checking(ref: Board, ctx: Ctx<PiRoamPrincipal>): Promise<FakeSession> {
		await ref.startTriage!({ issues: [1, 2] }, ctx);
		const first = await session(1, ctx);
		await report(first.session, 1, { verdict: "done", evidence: "Fixed in abc123." });
		await report(first.session, 2);
		assert.equal((await triaged(ref, 1, (one) => one?.first != null, ctx))?.stage, "checking");
		first.standing = "idle";
		return session(2, ctx);
	}

	it("gives a closing verdict, and no other, to another model as a claim to check", () =>
		asAnn(async (ref, ctx) => {
			const second = await checking(ref, ctx);
			assert.equal(second.model?.model, "claude-sonnet-5-6");
			assert.match(second.told[0]!.text, /Issues: #1\n/);
			assert.match(second.told[0]!.text, /Claims to check/);
			assert.match(second.told[0]!.text, /"verdict":"done","evidence":"Fixed in abc123\."/);
			const comment = commentOf({ verdict: "done", evidence: "Fixed in abc123." }, "main");
			await refused(ref.applyVerdict!({ issue: 1, look: "first", verdict: "done", comment }, ctx), "forbidden");
			assert.equal(repository.writes.length, 0, "nothing closes before its second look");
		}));

	it("shows both when they differ, one agreed when they don't", () =>
		asAnn(async (ref, ctx) => {
			const second = await checking(ref, ctx);
			await report(second.session, 1, { verdict: "ready", evidence: "Only half of it is there." });
			const both = await triaged(ref, 1, (one) => one?.stage === "judged", ctx);
			assert.deepEqual([both?.first?.verdict, both?.second?.verdict], ["done", "ready"]);
			await report(second.session, 1, { verdict: "done", evidence: "abc123 is in main." });
			await triaged(ref, 1, (one) => one?.second?.verdict === "done", ctx);
		}));

	it("keeps a verdict nobody could check, and says so", () =>
		asAnn(async (ref, ctx) => {
			const second = await checking(ref, ctx);
			second.standing = "failed";
			const again = await session(3, ctx);
			assert.equal(again.model?.model, "claude-sonnet-5-6", "still not the model of the first look");
			again.standing = "failed";
			const left = await triaged(ref, 1, (one) => one?.stage === "judged", ctx);
			assert.deepEqual([left?.first?.verdict, left?.second, left?.trouble], ["done", null, "failed"]);
		}));
});

describe("a person's decision", () => {
	/** Has issue `issue` judged by one session, and by a second one where it would close. */
	async function judge(ref: Board, issue: number, found: Partial<Report>, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		await ref.startTriage!({ issues: [issue] }, ctx);
		const first = await session(1, ctx);
		await report(first.session, issue, found);
		first.standing = "idle";
		if ((await triaged(ref, issue, (one) => one?.first != null, ctx))?.stage === "checking") {
			await report((await session(2, ctx)).session, issue, found);
		}
		await triaged(ref, issue, (one) => one?.stage === "judged", ctx);
	}

	it("closes with the comment that was shown, and nothing else", () =>
		asAnn(async (ref, ctx) => {
			const evidence = 'Fixed in abc123: `$(rm -rf /)`, "quotes" and @ann.';
			await judge(ref, 7, { verdict: "done", evidence }, ctx);
			const seen = { issue: 7, look: "first", verdict: "done" } as const;
			await refused(ref.applyVerdict!({ ...seen, comment: "Something else" }, ctx), "forbidden", "verdictChanged");
			assert.equal(repository.writes.length, 0);
			const comment = `Closing as completed: the work is in \`main\`.\n\n${evidence}`;
			await ref.applyVerdict!({ ...seen, comment }, ctx);
			await until(
				ref.snapshot!,
				(now) => now?.issues.every(({ number }) => number !== 7) === true,
				within("the look after the close", ctx),
			);
			await triaged(ref, 7, (one) => one === undefined, ctx);
			assert.deepEqual(repository.writes, [
				{ name: "addComment", variables: { issue: "issue:7", body: comment } },
				{ name: "closeIssue", variables: { issue: "issue:7", reason: "COMPLETED" } },
			]);
		}));

	it("relabels, taking the other triage labels off and no other", async () => {
		repository.issues.get(7)!.labels = ["bug", "needs-triage", "ready-for-human"];
		await asAnn(async (ref, ctx) => {
			await judge(ref, 7, { verdict: "ready" }, ctx);
			await ref.applyVerdict!({ issue: 7, look: "first", verdict: "ready", comment: "" }, ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);
			assert.deepEqual(repository.writes, [
				{ name: "addLabelsToLabelable", variables: { issue: "issue:7", label: "label:ready-for-agent" } },
				{ name: "removeLabelsFromLabelable", variables: { issue: "issue:7", label: "label:needs-triage" } },
				{ name: "removeLabelsFromLabelable", variables: { issue: "issue:7", label: "label:ready-for-human" } },
			]);
			assert.deepEqual(repository.issues.get(7)!.labels, ["bug", "ready-for-agent"]);
		});
	});

	it("keeps an applied decision on the board until its label goes, and a hold without touching GitHub", () =>
		asAnn(async (ref, ctx) => {
			await judge(ref, 7, { verdict: "decision", question: "Tabs or windows?" }, ctx);
			await ref.applyVerdict!({ issue: 7, look: "first", verdict: "decision", comment: "" }, ctx);
			await triaged(ref, 7, (one) => one?.stage === "applied", ctx);
			const looked = async () => {
				const before = ref.freshness!.value.checked;
				await ref.refresh!(ctx);
				await until(ref.freshness!, ({ checked }) => checked > before, within("a look", ctx));
			};
			await looked();
			await looked();
			assert.equal(ref.triaged!.value.find(({ issue }) => issue === 7)?.stage, "applied");
			repository.issues.get(7)!.labels = [];
			await ref.refresh!(ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);

			const writes = repository.writes.length;
			await ref.startTriage!({ issues: [8] }, ctx);
			await report((await session(2, ctx)).session, 8, { verdict: "hold" });
			await triaged(ref, 8, (one) => one?.stage === "judged", ctx);
			await ref.applyVerdict!({ issue: 8, look: "first", verdict: "hold", comment: "" }, ctx);
			await looked();
			await looked();
			assert.equal(ref.triaged!.value.find(({ issue }) => issue === 8)?.stage, "applied");
			assert.equal(repository.writes.length, writes);
		}));

	it("says why GitHub refused, and applies it on the next press", () =>
		asAnn(async (ref, ctx) => {
			await judge(ref, 7, { verdict: "ready" }, ctx);
			repository.before = async () => {
				throw new GitHubFailed("denied", "may not");
			};
			const press = { issue: 7, look: "first", verdict: "ready", comment: "" } as const;
			await ref.applyVerdict!(press, ctx);
			await triaged(ref, 7, (one) => one?.problem === "denied" && one.stage === "judged", ctx);
			repository.before = async () => {};
			await ref.applyVerdict!(press, ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);
		}));

	it("forgets a dismissed verdict, and drops one whose issue closed", () =>
		asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1, 2] }, ctx);
			const { session: only } = await session(1, ctx);
			await report(only, 1);
			await report(only, 2);
			await triaged(ref, 2, (one) => one?.stage === "judged", ctx);
			await ref.dismissVerdict!({ issue: 1 }, ctx);
			await triaged(ref, 1, (one) => one === undefined, ctx);
			assert.equal(await report(only, 1), false, "a session does not bring back what a person dismissed");
			repository.issues.get(2)!.open = false;
			await ref.refresh!(ctx);
			await triaged(ref, 2, (one) => one === undefined, ctx);
			assert.equal(repository.writes.length, 0);
		}));
});

describe("who may", () => {
	const TRIAGE = [
		"applyOwnVerdict",
		"applyVerdict",
		"checkTriage",
		"dismissVerdict",
		"setTriageModel",
		"showSession",
		"startTriage",
	];

	it("lets no agent start triage or decide, whatever its role, and no person below Editor", async () => {
		const agents = { kind: "worker", session: "setup" as SessionId } as const;
		await k.role(k.pi, board, { kind: "agent", session: agents.session }, "admin");
		const leo = await k.person("Leo");
		await k.role(k.pi, board, { kind: "person", person: leo.person }, "participant");
		for (const [who, may] of [
			[agents, false],
			[leo, false],
			[ann, true],
		] as const) {
			const granted = await k.granted(who, k.pi, board);
			assert.equal(granted.includes("read"), true);
			for (const method of TRIAGE)
				assert.equal(granted.includes(method), may, `${method} for ${JSON.stringify(who)}`);
		}
		await k.holding(agents, k.pi, board, async (ref) => {
			assert.equal(ref.applyVerdict, undefined);
			assert.equal(ref.startTriage, undefined);
		});
	});

	it("lets people freeze the default branch at Editor, and no agent, which reads it all the same", async () => {
		const agents = { kind: "worker", session: "setup" as SessionId } as const;
		await k.role(k.pi, board, { kind: "agent", session: agents.session }, "admin");
		const leo = await k.person("Leo");
		await k.role(k.pi, board, { kind: "person", person: leo.person }, "participant");
		assert.equal((await k.granted(ann, k.pi, board)).includes("setFrozen"), true);
		assert.equal((await k.granted(leo, k.pi, board)).includes("setFrozen"), false);
		assert.equal((await k.granted(agents, k.pi, board)).includes("setFrozen"), false);
		await asAnn(async (ref, ctx) => {
			assert.equal(ref.frozen!.value, false);
			await ref.setFrozen!({ frozen: true }, ctx);
		});
		await k.holding(agents, k.pi, board, async (ref, ctx) => {
			assert.equal(ref.setFrozen, undefined);
			await until(ref.frozen!, (frozen) => frozen, within("the freeze", ctx));
		});
	});

	it("takes no verdict from a person", async () => {
		await refused(
			k.host.root(
				async (ctx) =>
					(await ctx.get(TriageReports, { board })).report(
						{ issue: 1, verdict: "done", evidence: "x", confidence: "high" },
						ctx,
					),
				context,
				{ principal: ann },
			),
			"forbidden",
		);
	});

	it("refuses with why: no project, no Editor there, nothing left to judge", () =>
		asAnn(async (ref, ctx) => {
			desk.editor = false;
			await refused(ref.checkTriage!({}, ctx), "forbidden", "needsEditor");
			desk.project = null;
			await refused(ref.checkTriage!({}, ctx), "forbidden", "needsProject");
			await refused(ref.startTriage!({ issues: [1] }, ctx), "forbidden", "needsProject");
			Object.assign(desk, new FakeDesk());
			await ref.startTriage!({ issues: [1] }, ctx);
			await refused(ref.startTriage!({ issues: [1, 99] }, ctx), "forbidden", "nothingToTriage");
			assert.equal(await ref.startTriage!({ issues: [1, 2] }, ctx), 1, "the one that is in triage is left out");
			await refused(ref.dismissVerdict!({ issue: 1 }, ctx), "forbidden", "stillBusy");
		}));
});

describe("a person's own verdict", () => {
	/** Has issue 7 judged `ready`, its session over. */
	async function judged(ref: Board, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
		await ref.startTriage!({ issues: [7] }, ctx);
		const first = await session(1, ctx);
		await report(first.session, 7, { evidence: "All settled." });
		first.standing = "idle";
		await triaged(ref, 7, (one) => one?.stage === "judged", ctx);
	}
	const press = (own: OwnFinding) => ({ issue: 7, ...own, comment: commentOf(own, "main") });
	const looked = async (ref: Board, ctx: Ctx<PiRoamPrincipal>) => {
		const before = ref.freshness!.value.checked;
		await ref.refresh!(ctx);
		await until(ref.freshness!, ({ checked }) => checked > before, within("a look", ctx));
	};

	it("closes with the text they wrote, without a second look", () =>
		asAnn(async (ref, ctx) => {
			await judged(ref, ctx);
			const own = { verdict: "duplicate", evidence: "  Same crash as there.\n", duplicateOf: 3 } as const;
			const comment = "Closing as not planned: #3 covers this.\n\nSame crash as there.";
			await ref.applyOwnVerdict!({ issue: 7, ...own, comment }, ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);
			assert.equal(desk.sessions.length, 1);
			assert.deepEqual(repository.writes, [
				{ name: "addComment", variables: { issue: "issue:7", body: comment } },
				{ name: "closeIssue", variables: { issue: "issue:7", reason: "NOT_PLANNED" } },
			]);
		}));

	it("stays theirs when GitHub refuses, beside what the agents found, and goes through on the next press", () =>
		asAnn(async (ref, ctx) => {
			await judged(ref, ctx);
			repository.before = async () => {
				throw new GitHubFailed("denied", "may not");
			};
			const own = { verdict: "obsolete", evidence: "Gone since 2.0." } as const;
			await ref.applyOwnVerdict!(press(own), ctx);
			const refusedOne = await triaged(ref, 7, (one) => one?.problem === "denied", ctx);
			assert.deepEqual(refusedOne?.own, own);
			assert.deepEqual([refusedOne?.stage, refusedOne?.first?.verdict], ["judged", "ready"]);
			// The agents' verdict no longer counts, from an old page either.
			const theirs = { issue: 7, look: "first", verdict: "ready", comment: "" } as const;
			await refused(ref.applyVerdict!(theirs, ctx), "forbidden", "verdictChanged");
			repository.before = async () => {};
			await ref.applyOwnVerdict!(press(own), ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);
			assert.equal(repository.issues.get(7)!.open, false);
		}));

	it("is not judged again by the session it overrules", () =>
		asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [7, 8] }, ctx);
			const only = await session(1, ctx);
			await report(only.session, 7);
			await triaged(ref, 7, (one) => one?.stage === "judged", ctx);
			repository.before = async () => {
				throw new GitHubFailed("denied", "may not");
			};
			await ref.applyOwnVerdict!(press({ verdict: "device", evidence: "Try it on a phone." }), ctx);
			await triaged(ref, 7, (one) => one?.problem === "denied", ctx);
			assert.equal(await report(only.session, 7, { verdict: "done" }), false);
			assert.equal(ref.triaged!.value.find(({ issue }) => issue === 7)?.first?.verdict, "ready");
		}));

	it("can be given where no agent came to one", () =>
		asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [7] }, ctx);
			(await session(1, ctx)).standing = "stopped";
			await triaged(ref, 7, (one) => one?.stage === "stalled", ctx);
			await ref.applyOwnVerdict!(press({ verdict: "hold", evidence: "" }), ctx);
			const held = await triaged(ref, 7, (one) => one?.stage === "applied", ctx);
			assert.deepEqual([held?.first, held?.own], [null, { verdict: "hold", evidence: "" }]);
			await looked(ref, ctx);
			await looked(ref, ctx);
			assert.equal(ref.triaged!.value.length, 1, "remembered");
			assert.equal(repository.writes.length, 0);
		}));

	it("leaves its note on the board until its label goes, and nothing without a note", () =>
		asAnn(async (ref, ctx) => {
			await judged(ref, ctx);
			await ref.applyOwnVerdict!(press({ verdict: "ready", evidence: "Start with the parser." }), ctx);
			await triaged(ref, 7, (one) => one?.stage === "applied", ctx);
			await looked(ref, ctx);
			await looked(ref, ctx);
			assert.equal(ref.triaged!.value[0]?.own?.evidence, "Start with the parser.");
			repository.issues.get(7)!.labels = [];
			await ref.refresh!(ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);

			await ref.startTriage!({ issues: [7] }, ctx);
			await report((await session(2, ctx)).session, 7);
			await triaged(ref, 7, (one) => one?.stage === "judged", ctx);
			await ref.applyOwnVerdict!(press({ verdict: "info", evidence: "" }), ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);
			assert.deepEqual(repository.issues.get(7)!.labels, ["needs-info"]);
		}));

	it("goes when the issue is dismissed or triaged again", () =>
		asAnn(async (ref, ctx) => {
			await judged(ref, ctx);
			repository.before = async () => {
				throw new GitHubFailed("denied", "may not");
			};
			await ref.applyOwnVerdict!(press({ verdict: "ready", evidence: "" }), ctx);
			await triaged(ref, 7, (one) => one?.problem === "denied", ctx);
			await ref.startTriage!({ issues: [7] }, ctx);
			const again = await triaged(ref, 7, (one) => one?.stage === "queued" || one?.stage === "judging", ctx);
			assert.deepEqual([again?.own, again?.chosen], [null, "first"]);
			await report((await session(2, ctx)).session, 7);
			await triaged(ref, 7, (one) => one?.stage === "judged", ctx);
			await ref.applyOwnVerdict!(press({ verdict: "ready", evidence: "" }), ctx);
			await triaged(ref, 7, (one) => one?.problem === "denied", ctx);
			await ref.dismissVerdict!({ issue: 7 }, ctx);
			await triaged(ref, 7, (one) => one === undefined, ctx);
			const owns = await (await k.host.get(TriageStore, {}, ctx)).owns.ofBoard.page({ board }, 10, ctx);
			assert.deepEqual(owns.items, []);
		}));

	it("is refused while the issue is busy or out of triage, and when it is incomplete or not what was shown", () =>
		asAnn(async (ref, ctx) => {
			const ready = press({ verdict: "ready", evidence: "" });
			await refused(ref.applyOwnVerdict!(ready, ctx), "forbidden", "noResult");
			await ref.startTriage!({ issues: [7] }, ctx);
			await refused(ref.applyOwnVerdict!(ready, ctx), "forbidden", "stillBusy");
			const { session: only } = await session(1, ctx);
			await refused(ref.applyOwnVerdict!(ready, ctx), "forbidden", "stillBusy");
			await report(only, 7);
			await triaged(ref, 7, (one) => one?.stage === "judged", ctx);
			const tries = [
				[press({ verdict: "done", evidence: " \n" }), "ownLacks_text"],
				[press({ verdict: "duplicate", evidence: "Same." }), "ownLacks_duplicate"],
				[press({ verdict: "duplicate", evidence: "Same.", duplicateOf: 7 }), "ownLacks_itself"],
				[{ ...press({ verdict: "done", evidence: "Fixed." }), comment: "Something else" }, "verdictChanged"],
			] as const;
			for (const [args, why] of tries) await refused(ref.applyOwnVerdict!(args, ctx), "forbidden", why);
			await refused(ref.applyOwnVerdict!({ ...ready, verdict: "unsure" as never }, ctx), "invalid");
			assert.equal(ref.triaged!.value[0]?.own, null);
			assert.equal(repository.writes.length, 0);
		}));
});

describe("a restart in the middle", () => {
	it("finishes a person's own close it had begun", async () => {
		const own = { verdict: "done", evidence: "Shipped in 2.1." } as const;
		await asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1] }, ctx);
			await report((await session(1, ctx)).session, 1);
			await triaged(ref, 1, (one) => one?.stage === "judged", ctx);
			let reached = () => {};
			const closing = new Promise<void>((resolve) => {
				reached = resolve;
			});
			repository.before = async ({ name }, during) => {
				if (name !== "closeIssue") return;
				reached();
				await untilAborted(during);
				throw new Error("stopped");
			};
			await ref.applyOwnVerdict!({ issue: 1, ...own, comment: commentOf(own, "main") }, ctx);
			await closing;
		});
		repository.before = async () => {};
		await k.reload();
		await asAnn(async (ref, ctx) => void (await triaged(ref, 1, (one) => one === undefined, ctx)));
		assert.deepEqual(
			repository.writes.map(({ name, variables }) => [name, variables.body ?? variables.reason]),
			[
				["addComment", commentOf(own, "main")],
				["closeIssue", "COMPLETED"],
			],
		);
	});

	it("goes on with the sessions it had and the batches that waited", async () => {
		await asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1, 2, 3, 4, 5, 6, 7, 8, 9] }, ctx);
			await session(2, ctx);
		});
		const first = desk.sessions[0]!;
		await report(first.session, 1, { verdict: "obsolete" });
		await k.reload();
		await asAnn(async (ref, ctx) => {
			assert.equal(desk.sessions.length, 2, "no session is made twice");
			for (const issue of [2, 3, 4]) await report(first.session, issue);
			first.standing = "idle";
			const third = await session(3, ctx);
			assert.match(third.told[0]!.text, /Issues: #9\n/);
			third.standing = "idle";
			await report(third.session, 9);
			assert.match((await session(4, ctx)).told[0]!.text, /Claims to check/);
			assert.equal(ref.triaged!.value.length, 9);
		});
	});

	it("briefs the session it had made, not another", async () => {
		let reached = () => {};
		const telling = new Promise<void>((resolve) => {
			reached = resolve;
		});
		desk.beforeTell = () => {
			reached();
			return new Promise(() => {});
		};
		await asAnn(async (ref, ctx) => void (await ref.startTriage!({ issues: [1] }, ctx)));
		await telling;
		desk.beforeTell = async () => {};
		await k.reload();
		await asAnn(async (_ref, ctx) => {
			const only = await session(1, ctx);
			assert.equal(only.told.length, 1);
			assert.equal(desk.sessions.length, 1);
		});
	});

	it("finishes a close it had begun, and posts its comment once", async () => {
		await asAnn(async (ref, ctx) => {
			await ref.startTriage!({ issues: [1] }, ctx);
			const found = { verdict: "obsolete", evidence: "Gone since 2.0." } as const;
			const first = await session(1, ctx);
			await report(first.session, 1, found);
			first.standing = "idle";
			await report((await session(2, ctx)).session, 1, found);
			await triaged(ref, 1, (one) => one?.stage === "judged", ctx);
			let reached = () => {};
			const closing = new Promise<void>((resolve) => {
				reached = resolve;
			});
			repository.before = async ({ name }, during) => {
				if (name !== "closeIssue") return;
				reached();
				// As gh does: it answers nothing until the server's end stops it.
				await untilAborted(during);
				throw new Error("stopped");
			};
			const comment = commentOf(found, "main");
			await ref.applyVerdict!({ issue: 1, look: "first", verdict: "obsolete", comment }, ctx);
			await closing;
		});
		repository.before = async () => {};
		await k.reload();
		await asAnn(async (ref, ctx) => {
			await triaged(ref, 1, (one) => one === undefined, ctx);
		});
		assert.deepEqual(
			repository.writes.map(({ name }) => name),
			["addComment", "closeIssue"],
		);
		assert.equal(repository.writes[1]?.variables.reason, "NOT_PLANNED");
	});
});
