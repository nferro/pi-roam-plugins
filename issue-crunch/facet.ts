// The plugin's server side, over the GitHub and the Pi it is given: `server.ts` gives it the `gh` program and Pi's own
// sessions and machines, a test fakes of them.
import {
	type Caller,
	type Context,
	defineFacet,
	type EpochMs,
	epochNow,
	forbidden,
	type PersonId,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveApplies } from "./applies.ts";
import { worktreesLack } from "./branches.ts";
import { isGoodLook } from "./clean-ups.ts";
import { RETRY_MS, serveCodingLoop } from "./coding-loop.ts";
import { serveCodingReports } from "./coding-reports.ts";
import { CodingStore, RUNS_MAX, serveCodingStore, shownRun, underWay } from "./coding-store.ts";
import {
	BoardKind,
	BUSY,
	type Freshness,
	type Loss,
	type Queue,
	type Remains,
	type ReviewModels,
	type ShownReview,
	type TriageModels,
} from "./contract.ts";
import { type Asked, serveCoordinating } from "./coordinator.ts";
import { serveCoordinatorReads } from "./coordinator-reads.ts";
import { CoordinatorStore, serveCoordinatorStore } from "./coordinator-store.ts";
import { type DeskOf, piDesk } from "./desk.ts";
import { FreezeGate } from "./freeze-gate.ts";
import { PAUSE_MS } from "./git.ts";
import type { GitHub } from "./github.ts";
import { because, type Why } from "./keep-rules.ts";
import { serveLooks } from "./looks.ts";
import { type MachinesOf, piMachines, serveReach } from "./machine.ts";
import { MERGED_MAX, PRESSES_MAX, shownMerge } from "./merge-store.ts";
import { serveMerges } from "./merges.ts";
import { messages } from "./messages.ts";
import { codingModel } from "./models.ts";
import { type Item, itemsOf, keyOf, mayCheck, mayThrowAway, shownRemains, stateOf } from "./remains.ts";
import { lossAt } from "./remains-look.ts";
import { commandsOf, itemsIn, lookingAt, serveRemainsLoop, whyFailed } from "./remains-loop.ts";
import { REMAINS_MAX } from "./remains-store.ts";
import { serveReports } from "./reports.ts";
import { serveReviewLoop } from "./review-loop.ts";
import { serveReviewReports } from "./review-reports.ts";
import { factsOf, REVIEWS_MAX, shownReview } from "./review-store.ts";
import { runOfPull } from "./reviews.ts";
import { holdsAnswer } from "./runs.ts";
import { keptOf } from "./sections.ts";
import { isOpen, notStartable } from "./startable.ts";
import { BoardStore, serveStore } from "./store.ts";
import { PACE, type Pace, serveTriageLoop } from "./triage-loop.ts";
import { ISSUES_MAX, serveTriageStore, TriageStore, withOwn } from "./triage-store.ts";
import { Turns } from "./turns.ts";
import { ownLacks, ownOf } from "./verdicts.ts";
import { asVersion2 } from "./version-2.ts";

/** A board nobody looked at yet. */
const UNSEEN: Freshness = { asked: 0 as EpochMs, checked: 0 as EpochMs, problem: "none" };

/** A board that chose no model. */
const NO_MODELS: TriageModels = { first: null, second: null };

/** A board that chose no model for its reviews. */
const NO_REVIEW_MODELS: ReviewModels = { review: null, recheck: null };

/** In place of when a question came, for a page from before version 6 of the kind. */
const UNTOLD = 0 as EpochMs;

/** In place of the coordinator of a board that has none. */
const NO_SESSION = "" as SessionId;

/** The queue of a board nobody queued anything on. */
const NO_QUEUE: Queue = { paused: 0, left: [] };

/** The server facet, over `github`, the sessions `deskOf` gives it and the machines `machinesOf` does. */
export function issueCrunchServer(
	github: GitHub,
	deskOf: DeskOf = piDesk,
	pace: Pace = PACE,
	machinesOf: MachinesOf = piMachines,
	retryMs = RETRY_MS,
) {
	return defineFacet((host) => {
		serveStore(host);
		serveTriageStore(host);
		serveCodingStore(host);
		serveCoordinatorStore(host);
		serveReach(host);
		serveLooks(host, github);
		serveApplies(host, github);
		const freezing = new FreezeGate();
		serveMerges(host, { github, deskOf, retryMs, freezing });
		serveTriageLoop(host, deskOf, pace);
		// Of all loops: one fetch, or removal, at a time in each clone.
		const fetches = new Turns();
		serveCodingLoop(host, { github, deskOf, machinesOf, pace, retryMs, fetches });
		serveReviewLoop(host, { deskOf, machinesOf, pace, retryMs, fetches });
		serveRemainsLoop(host, { github, deskOf, machinesOf, retryMs, fetches });
		serveReports(host);
		serveCodingReports(host, github);
		serveReviewReports(host, { github, deskOf, machinesOf, fetches, retryMs });
		serveCoordinatorReads(host);
		const coordinating = serveCoordinating(host, { deskOf, machinesOf });
		thingServer(host, BoardKind, {
			implement: ({ thing, caller, self }) => {
				const store = self.get(BoardStore, {});
				const triage = self.get(TriageStore, {});
				const coding = self.get(CodingStore, {});
				const coordinators = self.get(CoordinatorStore, {});
				const desk = deskOf(self);
				const machines = machinesOf(self);
				// Both read the board's one row: one read, declared by whichever builder runs first.
				const read = () => self.liveQuery(store.boards.one, { board: thing }, { first: 1 });
				let row: ReturnType<typeof read> | undefined;
				const theRow = () => {
					row ??= read();
					return row;
				};
				/** The default branch as the page shows it in a comment (`""`: GitHub was not read yet). */
				const defaultBranchOf = async (ctx: Context) =>
					(await store.snapshots.one.page({ board: thing }, 1, ctx)).items[0]?.defaultBranch ?? "";
				/** The board's repository now (`""`: none). */
				const repoNow = async (ctx: Context) =>
					(await store.boards.one.page({ board: thing }, 1, ctx)).items[0]?.repo ?? "";
				/** The board's place and runs, read once for all who show them. */
				const readPlace = () => self.liveQuery(coding.places.one, { board: thing }, { first: 1 });
				let place: ReturnType<typeof readPlace> | undefined;
				const thePlace = () => {
					place ??= readPlace();
					return place;
				};
				const theHeads = () => self.liveQuery(store.heads.one, { board: thing }, { first: 1 });
				/** Refuses, with why, a caller who may not have agents work on machine `machine` in the board's project. */
				const mayCode = async (machine: MachineId, ctx: Context) => {
					const person = personOf(caller);
					const project = await desk.projectOf(thing, ctx);
					if (project === null) {
						throw forbidden(`issue-crunch: board ${thing} lives in no project`, {
							message: messages.message("codeNeedsProject"),
						});
					}
					if (!(await machines.mayUse(person, { board: thing, project, machine }, ctx))) {
						throw forbidden(`issue-crunch: ${person} may not use machine ${machine} in ${project}`, {
							message: messages.message("codeNeedsMachine"),
						});
					}
					return { person, project };
				};
				/** Open pull request `pull` as the newest look found it, with the run it is of; refused when there is none. */
				const pullNow = async (pull: number, ctx: Context) => {
					const [snapshot] = (await store.snapshots.one.page({ board: thing }, 1, ctx)).items;
					const [look] = (await store.heads.one.page({ board: thing }, 1, ctx)).items;
					const known = snapshot?.pulls.find(({ number }) => number === pull);
					const same = snapshot !== undefined && snapshot.repo === look?.repo;
					const facts = same ? factsOf(snapshot, look.heads).find((one) => one.pull === pull) : undefined;
					const head = look?.heads.find((one) => one.pull === pull);
					if (!same || known === undefined || facts === undefined || head === undefined) {
						throw forbidden(`issue-crunch: #${pull} is no open pull request of board ${thing}`, {
							message: messages.message("noSuchPull", pull),
						});
					}
					const [review] = (await coding.reviews.one.page({ board: thing, pull }, 1, ctx)).items;
					const runs = (await coding.runs.ofBoard.page({ board: thing }, RUNS_MAX, ctx)).items;
					return { snapshot, now: { ...known, ...head, open: true }, facts, run: runOfPull(pull, review, runs) };
				};
				/** Sends a pull request back to its agent, for a person who may have it work. `review`: the one they read. */
				const sendBack = async (
					{ pull, note, review }: { pull: number; note: string; review?: ShownReview | null },
					ctx: Context,
				) => {
					const { snapshot, facts, run } = await pullNow(pull, ctx);
					// The run of a closed issue is over, though what it left is still known.
					if (run === undefined || !isOpen(snapshot, run.issue)) {
						throw forbidden(`issue-crunch: no agent of board ${thing} wrote #${pull}`, {
							message: messages.message("noSendBack", pull),
						});
					}
					// It goes on on the run's own machine, whatever the board says for new ones.
					const { person } = await mayCode(run.machine, ctx);
					return coding.sendBack({ board: thing, pull, by: person, note, facts, review }, ctx);
				};
				/** What the run named left, if a person `may` do that with it now; refused when not. */
				const leftBy = async (
					{ issue, orphan }: { issue: number; orphan: string },
					may: (item: Item) => boolean,
					ctx: Context,
				) => {
					const wanted = keyOf({ board: thing, issue, orphan });
					const item = (await itemsIn(coding, new Map(), ctx)).find((one) => keyOf(one) === wanted);
					if (item === undefined || !may(item)) {
						const why = item === undefined ? "remainsNone" : mayCheck(item) ? "remainsHalf" : "remainsBusy";
						throw forbidden(`issue-crunch: #${issue} of board ${thing} left nothing for that now (${why})`, {
							message: messages.message(why, issue),
						});
					}
					return item;
				};
				/** Whether the board's project has no such machine any more: nobody can look there, or remove anything. */
				const isGone = async ({ machine }: Item, ctx: Context) => {
					const project = await desk.projectOf(thing, ctx);
					return project !== null && !(await machines.has({ project, machine }, ctx));
				};
				/** The coordinator that the caller asks for: this board's, for the repository it follows now. */
				const askedCoordinator = async (ctx: Context): Promise<Asked> => {
					const by = personOf(caller);
					const repo = await repoNow(ctx);
					if (repo === "") {
						throw forbidden(`issue-crunch: board ${thing} follows no repository`, {
							message: messages.message("repoNone"),
						});
					}
					const [at] = (await coding.places.one.page({ board: thing }, 1, ctx)).items;
					return { board: thing, repo, by, place: at?.repo === repo ? at.workplace : undefined };
				};
				/** Refuses, with why, a triage that could start no session: no project, or a caller who may not. */
				const mayTriage = async (ctx: Context): Promise<PersonId> => {
					const person = personOf(caller);
					const project = await desk.projectOf(thing, ctx);
					if (project === null) {
						throw forbidden(`issue-crunch: board ${thing} lives in no project`, {
							message: messages.message("needsProject"),
						});
					}
					if (!(await desk.mayStart(person, project, ctx))) {
						throw forbidden(`issue-crunch: ${person} is no Editor of ${project}`, {
							message: messages.message("needsEditor"),
						});
					}
					return person;
				};
				return {
					repo: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.repo ?? ""),
					freshness: () => self.derive([theRow()], ([{ rows }]) => rows[0]?.freshness ?? UNSEEN),
					snapshot: () =>
						self.derive(
							[self.liveQuery(store.snapshots.one, { board: thing }, { first: 1 })],
							([{ rows }]) => rows[0] ?? null,
						),
					triaged: () =>
						self.derive(
							[
								theRow(),
								self.liveQuery(triage.issues.ofBoard, { board: thing }, { first: ISSUES_MAX }),
								self.liveQuery(triage.owns.ofBoard, { board: thing }, { first: ISSUES_MAX }),
							],
							// Of the repository the board names now: another one's numbers are other issues.
							([{ rows: boards }, { rows }, { rows: owns }]) =>
								rows
									.filter(({ repo }) => repo === boards[0]?.repo)
									.map(({ triaged }) => withOwn(triaged, owns)),
						),
					frozen: () =>
						self.derive(
							[self.liveQuery(store.freezes.one, { board: thing }, { first: 1 })],
							([{ rows }]) => rows[0] ?? false,
						),
					triageModels: () =>
						self.derive(
							[self.liveQuery(triage.models.one, { board: thing }, { first: 1 })],
							([{ rows }]) => rows[0] ?? NO_MODELS,
						),
					workplace: () =>
						self.derive([theRow(), thePlace()], ([{ rows: boards }, { rows }]) =>
							rows[0]?.repo === boards[0]?.repo ? (rows[0]?.workplace ?? null) : null,
						),
					runs: () =>
						self.derive(
							[theRow(), self.liveQuery(coding.runs.ofBoard, { board: thing }, { first: RUNS_MAX })],
							([{ rows: boards }, { rows }]) =>
								rows.filter(({ repo }) => repo === boards[0]?.repo).map(shownRun),
						),
					queue: () =>
						self.derive(
							[thePlace(), self.liveQuery(coding.left.ofBoard, { board: thing }, { first: ISSUES_MAX })],
							([{ rows: places }, { rows: left }]) =>
								places[0] === undefined && left.length === 0
									? NO_QUEUE
									: { paused: places[0]?.paused ?? 0, left: [...left] },
						),
					heads: () =>
						self.derive([theRow(), theHeads()], ([{ rows: boards }, { rows }]) =>
							rows[0]?.repo === boards[0]?.repo ? (rows[0]?.heads ?? []) : [],
						),
					reviews: () =>
						self.derive(
							[theRow(), self.liveQuery(coding.reviews.ofBoard, { board: thing }, { first: REVIEWS_MAX })],
							([{ rows: boards }, { rows }]) =>
								rows.filter(({ repo, over }) => repo === boards[0]?.repo && !over).map(shownReview),
						),
					rounds: () =>
						self.derive(
							[self.liveQuery(coding.rounds.ofBoard, { board: thing }, { first: RUNS_MAX })],
							([{ rows }]) => [...rows],
						),
					reviewModels: () =>
						self.derive(
							[self.liveQuery(coding.reviewModels.one, { board: thing }, { first: 1 })],
							([{ rows }]) => rows[0] ?? NO_REVIEW_MODELS,
						),
					merges: () =>
						self.derive(
							[theRow(), self.liveQuery(coding.presses.ofBoard, { board: thing }, { first: PRESSES_MAX })],
							([{ rows: boards }, { rows }]) =>
								rows.filter(({ repo }) => repo === boards[0]?.repo).map(shownMerge),
						),
					remains: () =>
						self.derive(
							[
								self.liveQuery(coding.runs.ofBoard, { board: thing }, { first: RUNS_MAX }),
								self.liveQuery(coding.orphans.ofBoard, { board: thing }, { first: REMAINS_MAX }),
								self.liveQuery(coding.cleanUps.ofBoard, { board: thing }, { first: REMAINS_MAX }),
							],
							([{ rows: runs }, { rows: orphans }, { rows: cleanUps }]): Remains[] =>
								// Whether its issue is closed, and who set it up, shows nowhere.
								itemsOf(
									runs,
									orphans,
									cleanUps,
									() => undefined,
									() => false,
								).flatMap((item) => shownRemains(item, Date.now()) ?? []),
						),
					coordinator: () =>
						self.derive(
							[theRow(), self.liveQuery(coordinators.coordinators.one, { board: thing }, { first: 1 })],
							([{ rows: boards }, { rows }]) =>
								rows[0]?.ready === true && rows[0].repo === boards[0]?.repo ? rows[0].session : NO_SESSION,
						),
					merged: () =>
						self.derive(
							[self.liveQuery(coding.merged.ofBoard, { board: thing }, { first: MERGED_MAX })],
							([{ rows }]) => [...rows],
						),
					refresh: (ctx) => store.ask({ board: thing }, ctx),
					setRepo: async ({ repo }, ctx) => {
						// Another name ends the freeze and opens its gate: no switch may come in between.
						const isOther = await freezing.alone(thing, async () => {
							const [before] = (await store.boards.one.page({ board: thing }, 1, ctx)).items;
							const other = before?.repo !== repo;
							// First: its agents must never start in the clone of another repository, and nothing is merged for it.
							if (other) {
								await coding.forget({ board: thing }, ctx);
								await coordinators.forget({ board: thing }, ctx);
							}
							await store.name({ board: thing, repo }, ctx);
							return other;
						});
						if (isOther) await triage.forget({ board: thing }, ctx);
						return null;
					},
					setFrozen: async ({ frozen }, ctx) => {
						await freezing.set({ boards: store, coding }, thing, frozen, ctx);
						return null;
					},
					checkTriage: async (_args, ctx) => {
						await mayTriage(ctx);
						return null;
					},
					startTriage: async ({ issues }, ctx) => {
						const by = await mayTriage(ctx);
						const [snapshot] = (await store.snapshots.one.page({ board: thing }, 1, ctx)).items;
						const building = underWay((await coding.runs.ofBoard.page({ board: thing }, RUNS_MAX, ctx)).items);
						const picked = new Set(issues.filter((issue) => !building.has(issue)));
						const open = snapshot?.issues.filter(({ number }) => picked.has(number)) ?? [];
						const queued =
							snapshot === undefined
								? 0
								: await triage.queue(
										{
											board: thing,
											repo: snapshot.repo,
											by,
											issues: open.map(({ number, parent }) =>
												parent === undefined ? { number } : { number, parent },
											),
										},
										ctx,
									);
						if (queued === 0) {
							throw forbidden("issue-crunch: none of these issues is open and out of triage", {
								message: messages.message("nothingToTriage"),
							});
						}
						return queued;
					},
					setTriageModel: ({ look, model }, ctx) => triage.setModel({ board: thing, look, model }, ctx),
					applyVerdict: async (seen, ctx) =>
						triage.apply({ board: thing, ...seen, defaultBranch: await defaultBranchOf(ctx) }, ctx),
					applyOwnVerdict: async ({ issue, comment, ...given }, ctx) => {
						const own = ownOf(given);
						const missing = ownLacks(issue, own);
						if (missing !== undefined) {
							throw forbidden(`issue-crunch: a verdict on #${issue} lacks its ${missing}`, {
								message: messages.message(`ownLacks_${missing}`),
							});
						}
						const defaultBranch = await defaultBranchOf(ctx);
						return triage.applyOwn({ board: thing, issue, own, comment, defaultBranch }, ctx);
					},
					setWorkplace: async (workplace, ctx) => {
						const { person } = await mayCode(workplace.machine, ctx);
						const lacks = worktreesLack(workplace.repository, workplace.worktrees);
						if (lacks !== undefined) {
							throw forbidden(`issue-crunch: worktrees can't go in ${workplace.worktrees} (${lacks})`, {
								message: messages.message(`worktrees_${lacks}`),
							});
						}
						const repo = await repoNow(ctx);
						if (repo === "") {
							throw forbidden(`issue-crunch: board ${thing} follows no repository`, {
								message: messages.message("repoNone"),
							});
						}
						return coding.setPlace({ board: thing, repo, workplace, by: person }, ctx);
					},
					queueIssue: async ({ issue }, ctx) => {
						const [at] = (await coding.places.one.page({ board: thing }, 1, ctx)).items;
						if (at === undefined || at.repo !== (await repoNow(ctx))) {
							throw forbidden(`issue-crunch: board ${thing} has no workplace`, {
								message: messages.message("noWorkplace"),
							});
						}
						const [run] = (await coding.runs.one.page({ board: thing, issue }, 1, ctx)).items;
						const queue = (by: PersonId) => coding.queue({ board: thing, issue, repo: at.repo, by }, ctx);
						const [snapshot] = (await store.snapshots.one.page({ board: thing }, 1, ctx)).items;
						if (run !== undefined && (run.resume || holdsAnswer(run))) {
							// A person's answer is still on its way: as for `answerRun`, its issue only has to be open.
							const { person } = await mayCode(run.machine, ctx);
							if (snapshot !== undefined && isOpen(snapshot, issue)) return queue(person);
							throw forbidden(`issue-crunch: #${issue} is closed`, {
								message: messages.message("left_closed", issue),
							});
						}
						// One that ended with its pull request open goes on with that, not from the start.
						const reviews = (await coding.reviews.ofBoard.page({ board: thing }, REVIEWS_MAX, ctx)).items;
						const open = new Set(snapshot?.pulls.map(({ number }) => number));
						const opened = reviews.find((review) => review.issue === issue && open.has(review.pull));
						if (opened !== undefined && run !== undefined && run.stage !== "pr") {
							return sendBack({ pull: opened.pull, note: "" }, ctx);
						}
						// One that has a worktree goes on in that, wherever new ones go.
						const machine = run !== undefined && run.tree !== "none" ? run.machine : at.workplace.machine;
						const { person, project } = await mayCode(machine, ctx);
						if (codingModel(at.workplace.model, await desk.offers(project, ctx)) === null) {
							throw forbidden(`issue-crunch: no coding model is offered in ${project}`, {
								message: messages.message(at.workplace.model === null ? "noCodingModel" : "codingModelGone"),
							});
						}
						const rows = (await triage.issues.ofBoard.page({ board: thing }, ISSUES_MAX, ctx)).items;
						const owns = (await triage.owns.ofBoard.page({ board: thing }, ISSUES_MAX, ctx)).items;
						const triaged = rows.map((one) => withOwn(one.triaged, owns));
						if (triaged.some((one) => one.issue === issue && BUSY.has(one.stage))) {
							throw forbidden(`issue-crunch: #${issue} is in triage`, {
								message: messages.message("stillBusy", issue),
							});
						}
						const why = snapshot === undefined ? "closed" : notStartable(snapshot, keptOf(triaged), issue);
						if (why !== undefined) {
							throw forbidden(`issue-crunch: #${issue} can't be built now (${why})`, {
								message: messages.message(`left_${why}`, issue),
							});
						}
						return queue(person);
					},
					moveToTop: ({ issue }, ctx) => coding.toTop({ board: thing, issue }, ctx),
					removeFromQueue: ({ issue }, ctx) => coding.unqueue({ board: thing, issue }, ctx),
					answerRun: async ({ issue, answer, since }, ctx) => {
						const [run] = (await coding.runs.one.page({ board: thing, issue }, 1, ctx)).items;
						if (run === undefined) {
							throw forbidden(`issue-crunch: #${issue} is not being built`, {
								message: messages.message("noQuestion", issue),
							});
						}
						// Its agent goes on on the run's own machine, whatever the board says for new ones.
						const { person } = await mayCode(run.machine, ctx);
						const seen = since === UNTOLD ? undefined : since;
						return coding.answer({ board: thing, issue, by: person, answer, since: seen }, ctx);
					},
					checkRemains: async (of, ctx) => {
						const item = await leftBy(of, mayCheck, ctx);
						// On the machine where it is, whatever the board says for new ones. One that is gone asks nobody's rights.
						const by = (await isGone(item, ctx)) ? personOf(caller) : (await mayCode(item.machine, ctx)).person;
						return coding.askCleanUp({ board: thing, ...of, by, press: null }, ctx);
					},
					lookAtRemains: async (of, ctx) => {
						const item = await leftBy(of, mayThrowAway, ctx);
						const { worktree, branch } = item;
						// Before anything is looked at: what changes while it is counts as changed since.
						const at = epochNow();
						const barred = (why: Why): Loss => ({
							worktree,
							branch,
							commit: "",
							print: "",
							at,
							lost: [],
							bars: [why],
						});
						if (await isGone(item, ctx)) return barred(because("noMachine"));
						const { person, project } = await mayCode(item.machine, ctx);
						try {
							const commands = commandsOf(machines, item, project, person);
							const looking = await lookingAt(
								{ commands, fetches, pauseMs: Math.min(PAUSE_MS, retryMs) },
								item,
								ctx,
							);
							if ("kind" in looking) return barred(looking);
							return (await lossAt(looking, item, { at, run: stateOf(item) }, ctx)).loss;
						} catch (error) {
							ctx.abortSignal?.throwIfAborted();
							return barred(whyFailed(error));
						}
					},
					// Stored here with what the person saw; `remains-loop.ts` looks at all of it again before it removes anything.
					throwAway: async ({ commit, print, at, ...of }, ctx) => {
						const item = await leftBy(of, mayThrowAway, ctx);
						const { person } = await mayCode(item.machine, ctx);
						// The print names the time as well, so no other can be claimed.
						if (!isGoodLook(at, epochNow())) return "old";
						const press = { commit, print, lookedAt: at };
						await coding.askCleanUp({ board: thing, ...of, by: person, press }, ctx);
						return "taken";
					},
					dismissRemains: (of, ctx) => {
						personOf(caller);
						return coding.dismissRemains({ board: thing, ...of }, ctx);
					},
					forgetRun: async (of, ctx) => {
						personOf(caller);
						const item = await leftBy(of, mayCheck, ctx);
						if (!(await isGone(item, ctx))) {
							throw forbidden(`issue-crunch: the project has the machine of #${of.issue}`, {
								message: messages.message("machineThere", of.issue),
							});
						}
						return coding.giveUp({ board: thing, ...of }, ctx);
					},
					stopRun: ({ issue }, ctx) => coding.stop({ board: thing, issue }, ctx),
					resumeQueue: (_args, ctx) => coding.resume({ board: thing }, ctx),
					dismissLeft: (_args, ctx) => coding.dismissLeft({ board: thing }, ctx),
					reviewPull: async ({ pull }, ctx) => {
						const [at] = (await coding.places.one.page({ board: thing }, 1, ctx)).items;
						if (at === undefined || at.repo !== (await repoNow(ctx))) {
							throw forbidden(`issue-crunch: board ${thing} has no workplace`, {
								message: messages.message("noWorkplace"),
							});
						}
						const { person } = await mayCode(at.workplace.machine, ctx);
						const { facts, run } = await pullNow(pull, ctx);
						return coding.askReview(
							{ board: thing, repo: at.repo, pull, issue: run?.issue ?? 0, by: person, facts },
							ctx,
						);
					},
					sendBack,
					setReviewModel: ({ look, model }, ctx) => coding.setReviewModel({ board: thing, look, model }, ctx),
					// Looked at here with what the person saw, and once more by `merges.ts`, just before GitHub is asked.
					mergePull: async (seen, ctx) => {
						const by = personOf(caller);
						// A switch that failed halfway must not keep the gate shut.
						await freezing.follow({ boards: store, coding }, thing, ctx);
						const [frozen = false] = (await store.freezes.one.page({ board: thing }, 1, ctx)).items;
						const { snapshot, now } = await pullNow(seen.pull, ctx);
						const looked = { pull: { ...now, defaultBranch: snapshot.defaultBranch }, frozen };
						return coding.press({ board: thing, repo: snapshot.repo, by, seen, looked }, ctx);
					},
					dismissVerdict: ({ issue }, ctx) => triage.dismiss({ board: thing, issue }, ctx),
					// As the person who asks, in their own call: they bring back only what their role lets them.
					showSession: async ({ session }, ctx) => {
						// One they may not bring back stays there, and opening it says so.
						await desk.bringBack(session, ctx);
						return null;
					},
					openCoordinator: async (_args, ctx) => coordinating.open(await askedCoordinator(ctx), ctx),
					renewCoordinator: async ({ seen }, ctx) => coordinating.renew(await askedCoordinator(ctx), seen, ctx),
				};
			},
			/**
			 * A page or a session that still holds an older version goes on as it was. Only version 2's triage and version 4's
			 * answer changed since: a page from before can't say which question it showed.
			 */
			accepts: {
				1: {},
				2: { state: { triaged: (now) => now.map(asVersion2) } },
				3: {},
				4: { methods: { answerRun: { args: (old) => ({ ...old, since: UNTOLD }) } } },
				5: { methods: { answerRun: { args: (old) => ({ ...old, since: UNTOLD }) } } },
				6: {},
			},
			/** The board's row, before the commit that makes it: the loop finds it there. */
			making: async ({ thing, input }, ctx) => {
				await (await ctx.get(BoardStore, {})).name({ board: thing, repo: input.repo ?? "" }, ctx);
			},
			/** Its rows go with it. The things layer may run this again: `clear` is safe to repeat. */
			deleted: async (thing, ctx) => {
				await (await ctx.get(BoardStore, {})).clear({ board: thing }, ctx);
				await (await ctx.get(TriageStore, {})).clear({ board: thing }, ctx);
				await (await ctx.get(CodingStore, {})).clear({ board: thing }, ctx);
				// Its session stays as it is: it holds a person's conversation.
				await (await ctx.get(CoordinatorStore, {})).forget({ board: thing }, ctx);
			},
		});
	});
}

/** The person calling: the Triage, Code and Merge ticks are people's alone, so anyone else is a mistake of ours. */
function personOf(caller: Caller): PersonId {
	if (caller.kind !== "person") throw forbidden("issue-crunch: only a person starts agents or merges");
	return caller.person;
}
