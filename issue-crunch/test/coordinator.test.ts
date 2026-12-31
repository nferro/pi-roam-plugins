// The board's coordinator on the server, over a fake Pi: one session for each board, whatever is pressed twice, cut short,
// archived or removed; what it is made with; who may not; and what becomes of it with the board.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, until } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { refused, within } from "@earendil-works/pi-roam/v1/testing";
import { FIRST_QUESTION, RULES_NAME } from "../coordinator-rules.ts";
import { offering } from "./fake-desk.ts";
import { aWhile, eventually, ReviewStage } from "./review-stage.ts";

let s: ReviewStage;
beforeEach(async () => {
	s = new ReviewStage();
	await s.open();
});
afterEach(() => s.close());

/** Checks that `session` has all that a coordinator has, once. */
function isWhole(session: SessionId, called = "Coordinator"): void {
	const its = s.desk.of(session);
	assert.deepEqual([its.name, its.armed, its.archived], [called, false, false]);
	assert.deepEqual([...its.rules.keys()], [RULES_NAME]);
	assert.deepEqual(
		its.told.map(({ text }) => text),
		[FIRST_QUESTION],
	);
}

describe("one session", () => {
	it("is made where agents work, for who pressed, with its rules before its first question", () =>
		s.coding(async (ref, ctx) => {
			let hadRules = false;
			s.desk.beforeTell = async () => {
				hadRules = s.desk.sessions[0]!.rules.size === 1 && !s.desk.sessions[0]!.armed;
			};
			const session = await ref.openCoordinator!({}, ctx);
			isWhole(session);
			assert.equal(hadRules, true);
			const { project, person, model, at } = s.desk.of(session);
			assert.deepEqual([project, person], [s.desk.project, s.ann.person]);
			assert.deepEqual(at, { machine: "mac", folder: s.on.repository });
			assert.deepEqual(model, { provider: "acme", model: "claude-opus-5-6", thinking: "medium" });
			assert.equal(ref.coordinator!.value, session);
			assert.equal(await ref.openCoordinator!({}, ctx), session, "opened, not made again");
			assert.equal(s.desk.sessions.length, 1);
			isWhole(session);
		}));

	it("is one for two presses at once, by one person and by two", () =>
		s.asAnn(async (ref, ctx) => {
			s.desk.beforeOpen = async () => void (await aWhile());
			const bob = await s.k.person("Bob");
			await s.as(bob, async (theirs, inner) => {
				const [one, two, three] = await Promise.all([
					ref.openCoordinator!({}, ctx),
					ref.openCoordinator!({}, ctx),
					theirs.openCoordinator!({}, inner),
				]);
				assert.deepEqual([two, three], [one, one]);
				assert.equal(s.desk.sessions.length, 1);
				isWhole(one);
			});
		}));

	for (const step of ["open", "disarm", "instruct", "tell"] as const) {
		it(`is the same one when the next press goes on after \`${step}\` failed`, () =>
			s.asAnn(async (ref, ctx) => {
				const fail = async () => {
					throw new Error("no worker");
				};
				if (step === "open") s.desk.afterOpen = fail;
				else s.desk.beforeStep = async (now) => (now === step ? fail() : undefined);
				await refused(ref.openCoordinator!({}, ctx), "forbidden", "coordinatorFailed");
				assert.equal(ref.coordinator!.value, "", "it is not shown before it is whole");
				s.desk.afterOpen = async () => {};
				s.desk.beforeStep = async () => {};
				isWhole(await ref.openCoordinator!({}, ctx));
				assert.equal(s.desk.sessions.length, 1);
			}));
	}

	it("is the same one after a restart in the middle, before anyone knew which it was", async () => {
		let reached = () => {};
		const made = new Promise<void>((resolve) => {
			reached = resolve;
		});
		let go = () => {};
		s.desk.afterOpen = async () => {
			reached();
			// The server ends before anyone hears of the session.
			await new Promise<void>((resolve) => {
				go = resolve;
			});
		};
		await s.asAnn(async (ref, ctx) => {
			ref.openCoordinator!({}, ctx).catch(() => {});
			await made;
		});
		await s.k.reload();
		s.desk.afterOpen = async () => {};
		await s.asAnn(async (ref, ctx) => {
			const session = await ref.openCoordinator!({}, ctx);
			isWhole(session);
			// What the old server still does changes nothing.
			go();
			await aWhile();
			assert.equal(s.desk.sessions.length, 1);
			isWhole(session);
		});
	});

	it("is made to its end when the person closes the page meanwhile", async () => {
		let begun = () => {};
		const opening = new Promise<void>((resolve) => {
			begun = resolve;
		});
		let go = () => {};
		s.desk.beforeOpen = async () => {
			begun();
			await new Promise<void>((resolve) => {
				go = resolve;
			});
		};
		await s.asAnn(async (ref, ctx) => {
			ref.openCoordinator!({}, ctx).catch(() => {});
			await opening;
		});
		s.desk.beforeOpen = async () => {};
		go();
		await s.asAnn(async (ref, ctx) => {
			// Nobody pressed again.
			await until(ref.coordinator!, (now) => now !== "", within("the coordinator", ctx));
			assert.equal(s.desk.sessions.length, 1);
			isWhole(await ref.openCoordinator!({}, ctx));
		});
	});

	it("comes back from the archive", () =>
		s.asAnn(async (ref, ctx) => {
			const session = await ref.openCoordinator!({}, ctx);
			s.desk.of(session).archived = true;
			assert.equal(await ref.openCoordinator!({}, ctx), session);
			isWhole(session);
			assert.equal(s.desk.sessions.length, 1);
		}));

	it("comes back too when it was archived before it was whole, and is finished", () =>
		s.asAnn(async (ref, ctx) => {
			s.desk.beforeStep = async () => {
				throw new Error("no worker");
			};
			await refused(ref.openCoordinator!({}, ctx), "forbidden", "coordinatorFailed");
			s.desk.beforeStep = async () => {};
			s.desk.sessions[0]!.archived = true;
			isWhole(await ref.openCoordinator!({}, ctx));
			assert.equal(s.desk.sessions.length, 1);
		}));

	it("stays in the archive for a person who may not bring it back, and no other is made", () =>
		s.asAnn(async (ref, ctx) => {
			const session = await ref.openCoordinator!({}, ctx);
			s.desk.of(session).archived = true;
			s.desk.editor = false;
			await refused(ref.openCoordinator!({}, ctx), "forbidden", "coordinatorArchived");
			assert.equal(s.desk.sessions.length, 1);
		}));

	it("is another one once it was removed", () =>
		s.asAnn(async (ref, ctx) => {
			const session = await ref.openCoordinator!({}, ctx);
			s.desk.removed.add(session);
			const next = await ref.openCoordinator!({}, ctx);
			assert.notEqual(next, session);
			isWhole(next);
			assert.equal(await ref.openCoordinator!({}, ctx), next);
			assert.equal(s.desk.sessions.length, 2);
		}));

	it("is another one when it was removed before it was whole", () =>
		s.asAnn(async (ref, ctx) => {
			s.desk.beforeStep = async () => {
				throw new Error("no worker");
			};
			await refused(ref.openCoordinator!({}, ctx), "forbidden", "coordinatorFailed");
			s.desk.beforeStep = async () => {};
			s.desk.removed.add(s.desk.sessions[0]!.session);
			const next = await ref.openCoordinator!({}, ctx);
			assert.notEqual(next, s.desk.sessions[0]!.session);
			isWhole(next);
		}));

	it("keeps its first name when it can't be renamed, and is whole all the same", () =>
		s.asAnn(async (ref, ctx) => {
			s.desk.beforeStep = async (step) => {
				if (step === "rename") throw new Error("no");
			};
			const session = await ref.openCoordinator!({}, ctx);
			assert.equal(ref.coordinator!.value, session);
		}));

	it("is called after its board where the project has another", () =>
		s.asAnn(async (ref, ctx) => {
			s.desk.only = false;
			isWhole(await ref.openCoordinator!({}, ctx), "Coordinator: Another board");
		}));
});

describe("start afresh", () => {
	it("archives the one there is and makes another, once for two presses", () =>
		s.asAnn(async (ref, ctx) => {
			const first = await ref.openCoordinator!({}, ctx);
			const [one, two] = await Promise.all([
				ref.renewCoordinator!({ seen: first }, ctx),
				ref.renewCoordinator!({ seen: first }, ctx),
			]);
			assert.deepEqual([one !== first, two], [true, one]);
			assert.deepEqual([s.desk.sessions.length, s.desk.of(first).archived], [2, true]);
			assert.equal(s.desk.of(first).stopped, true, "it was at work");
			isWhole(one);
		}));

	it("leaves the old one alone while no other can be made", () =>
		s.asAnn(async (ref, ctx) => {
			const first = await ref.openCoordinator!({}, ctx);
			s.desk.rows = [];
			await refused(ref.renewCoordinator!({ seen: first }, ctx), "forbidden", "coordinatorNeedsModel");
			assert.deepEqual([s.desk.of(first).archived, ref.coordinator!.value], [false, first]);
		}));

	it("goes on with the new one after it was cut short, and archives the old one", () =>
		s.asAnn(async (ref, ctx) => {
			const first = await ref.openCoordinator!({}, ctx);
			s.desk.beforeOpen = async () => {
				throw new Error("no");
			};
			await refused(ref.renewCoordinator!({ seen: first }, ctx), "forbidden", "coordinatorFailed");
			s.desk.beforeOpen = async () => {};
			const next = await ref.openCoordinator!({}, ctx);
			assert.notEqual(next, first);
			assert.deepEqual([s.desk.of(first).archived, s.desk.sessions.length], [true, 2]);
			isWhole(next);
		}));
});

describe("a coordinator that can't be made", () => {
	it("says why: no project, no Editor there, no machine, no model", () =>
		s.coding(async (ref, ctx) => {
			const project = s.desk.project;
			const why = (key: string) => refused(ref.openCoordinator!({}, ctx), "forbidden", key);
			s.desk.project = null;
			await why("coordinatorNeedsProject");
			s.desk.project = project;
			s.desk.editor = false;
			await why("coordinatorNeedsEditor");
			s.desk.editor = true;
			s.machines.barred.add(s.ann.person);
			await why("codeNeedsMachine");
			s.machines.barred.clear();
			s.desk.rows = [offering("acme", "MiniMax-M4")];
			await why("coordinatorNeedsModel");
			assert.equal(s.desk.sessions.length, 0);
			s.desk.rows = [offering("acme", "claude-sonnet-5-6")];
			const session = await ref.openCoordinator!({}, ctx);
			assert.deepEqual(s.desk.of(session).model, {
				provider: "acme",
				model: "claude-sonnet-5-6",
				thinking: "medium",
			});
		}));

	it("works where the project's sessions do while nobody said where agents work", () =>
		s.asAnn(async (ref, ctx) => {
			s.machines.barred.add(s.ann.person);
			assert.equal(s.desk.of(await ref.openCoordinator!({}, ctx)).at, undefined);
		}));

	it("is not offered to a Viewer", async () => {
		const leo = await s.k.person("Leo");
		await s.k.role(s.k.pi, s.board, { kind: "person", person: leo.person }, "viewer");
		await s.as(leo, async (ref) => {
			assert.deepEqual([ref.openCoordinator, ref.renewCoordinator], [undefined, undefined]);
			assert.equal(ref.coordinator!.value, "");
		});
	});
});

describe("the board moves on", () => {
	it("forgets it with its repository, leaves its session, and doesn't find it again under the old name", () =>
		s.coding(async (ref, ctx) => {
			const first = await ref.openCoordinator!({}, ctx);
			await ref.setRepo!({ repo: "acme/site" }, ctx);
			assert.equal(ref.coordinator!.value, "");
			assert.deepEqual([s.desk.of(first).archived, s.desk.of(first).stopped], [false, false]);
			await ref.setRepo!({ repo: "acme/app" }, ctx);
			const next = await ref.openCoordinator!({}, ctx);
			assert.notEqual(next, first);
			// Where agents work was said for the other repository.
			assert.equal(s.desk.of(next).at, undefined);
		}));

	it("keeps none that was made while another repository was named", () =>
		s.asAnn(async (ref, ctx) => {
			s.desk.afterOpen = async () => {
				s.desk.afterOpen = async () => {};
				await ref.setRepo!({ repo: "acme/site" }, ctx);
			};
			await refused(ref.openCoordinator!({}, ctx), "forbidden", "coordinatorOver");
			assert.equal(s.desk.sessions[0]!.archived, true, "nobody has talked to it");
			isWhole(await ref.openCoordinator!({}, ctx));
		}));

	it("leaves its session when the board is deleted", async () => {
		await s.asAnn(async (ref, ctx) => void (await ref.openCoordinator!({}, ctx)));
		await s.removeBoard();
		await aWhile();
		assert.deepEqual([s.desk.sessions[0]!.archived, s.desk.sessions[0]!.stopped], [false, false]);
	});
});

it("remembers the merges it saw: a press here, and what GitHub says of an agent's pull request", () =>
	s.coding(async (ref, ctx) => {
		const { run } = await s.opened(ref, 1, 50, ctx);
		const reviewer = await s.reviewer(ref, 50, ctx);
		await s.reviewed(reviewer.session, 50, s.repository.pulls.find(({ number }) => number === 50)!.headRefOid);
		await s.review(ref, 50, "reviewed", ctx);
		await s.look(ref, ctx);
		await ref.mergePull!(s.press(ref, 50), ctx);
		await s.k.host.root((inner) => eventually(() => ref.merged!.value.length === 1, "the merge", inner), context);
		const [first] = ref.merged!.value;
		assert.equal(first?.pull, 50);
		assert.ok(Date.now() - first!.at < 60_000);
		assert.equal(run.issue, 1);
		assert.equal("mac" as MachineId, ref.workplace!.value?.machine);

		await s.opened(ref, 2, 51, ctx);
		s.merged(51, 2, 30);
		await ref.refresh!(ctx);
		await s.k.host.root((inner) => eventually(() => ref.merged!.value.length === 2, "the other", inner), context);
		const { at } = ref.merged!.value.find(({ pull }) => pull === 51)!;
		assert.ok(Date.now() - at >= 29 * 60_000, "GitHub's own time");
		assert.deepEqual(
			ref.merged!.value.map(({ pull }) => pull),
			[50, 51],
			"the newest first",
		);
	}));
