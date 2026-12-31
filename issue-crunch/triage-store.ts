// Triage's store: each issue in triage with what was found, the batches waiting for a session or running in one, and the
// models a board chose. Tables of its own beside the boards' (`store.ts`), whose shapes stay as version 1 wrote them.
// Every step of the way is one transaction here, so a restart finds each batch where it was. Server code of this plugin
// only: it checks no caller, but which session a batch belongs to.
import {
	and,
	arr,
	type Brand,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	forbidden,
	int,
	json,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice, type ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { batchesOf } from "./batches.ts";
import {
	ApplyProblem,
	BoardId,
	BUSY,
	type Choice,
	Judged,
	Look,
	Own,
	Report,
	Triaged,
	TriageModels,
	type TriageStage,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { issueCrunchPlugin } from "./plugin.ts";
import {
	type Confidence,
	closes,
	commentOf,
	type Effect,
	effectOf,
	keptAs,
	type OwnVerdict,
	type Verdict,
} from "./verdicts.ts";

/** A batch's id: they sort in the order they were queued. */
export type BatchId = Brand<string, "ferro.issue-crunch.batch">;
export const BatchId = str<BatchId>();

const NEVER = 0 as EpochMs;
export const NO_SESSION = "" as SessionId;

/**
 * Issues judged by one session. `attempt`: 1, or 2 after a failed session. `before`: the model that went before it and
 * must not look again (its id, `""`: none). `judge`: the model of its own session. `session` is `""` until one is made,
 * `briefedAt` 0 until it was told what to do. `heardAt`: its brief, its last verdict or its reminder.
 */
export const Batch = obj({
	batch: BatchId,
	board: BoardId,
	repo: str(),
	look: Look,
	attempt: int(),
	by: PersonId,
	issues: arr(int()),
	running: bool(),
	session: SessionId,
	before: str(),
	judge: str(),
	briefedAt: EpochMs,
	heardAt: EpochMs,
	remindedAt: EpochMs,
});
export type Batch = Static<typeof Batch>;

/**
 * An issue in triage, with its board and repository, and the comment a person approved with its close (`""`: none). A
 * person's own verdict is not in it (`own` is `null`): `withOwn` puts it there from `owns`.
 */
export const TriageRow = obj({ board: BoardId, repo: str(), comment: str(), triaged: Triaged });
export type TriageRow = Static<typeof TriageRow>;

/** A person's own verdict on an issue. */
export const OwnRow = obj({ issue: int(), own: Own });
export type OwnRow = Static<typeof OwnRow>;

/** `triaged` with the person's own verdict among `owns`, if it has one. */
export function withOwn(triaged: Triaged, owns: readonly OwnRow[]): Triaged {
	if (triaged.chosen !== "own") return triaged;
	return { ...triaged, own: owns.find(({ issue }) => issue === triaged.issue)?.own ?? null };
}

/** How a batch's session ended, as `steps.ts` decides it. */
export const Outcome = oneOf("finished", "retry", "failed", "stalled");
export type Outcome = Static<typeof Outcome>;

const OF_BATCH = { batch: BatchId };
const OF_ISSUE = { board: BoardId, issue: int() };

/** The issues of a board, and the applying ones of all, read at most this many at a time: more than a board holds. */
export const ISSUES_MAX = 1_000;

/** Batches one Pi keeps: more than people queue. */
export const BATCHES_MAX = 1_000;

export const TriageStore = issueCrunchPlugin.local("triage", {
	version: 3,
	params: {},
	members: {
		issues: queries(TriageRow, { ofBoard: obj({ board: BoardId }), applying: obj({}) }),
		/** People's own verdicts: an issue has one while its `chosen` is `own`, and while a later finding awaits a decision. */
		owns: queries(OwnRow, { ofBoard: obj({ board: BoardId }), one: obj(OF_ISSUE) }),
		batches: queries(Batch, { all: obj({}) }),
		models: queries(TriageModels, { one: obj({ board: BoardId }) }),
		setModel: method(obj({ board: BoardId, look: Look, model: nullable(ModelChoice) })),
		/** Queues those of `issues` not in triage already, in batches; answers how many. */
		queue: method(
			obj({
				board: BoardId,
				repo: str(),
				by: PersonId,
				issues: arr(obj({ number: int(), parent: opt(int()) })),
			}),
			int(),
		),
		/** Takes a batch out of the queue, before its session is made. */
		begin: method(obj(OF_BATCH)),
		/** Records a batch's session, before anything else is done with it. */
		opened: method(obj({ ...OF_BATCH, session: SessionId, judge: str() })),
		briefed: method(obj(OF_BATCH)),
		reminded: method(obj(OF_BATCH)),
		/** The batch's issues whose verdict from this look is still due. */
		unreported: method(obj(OF_BATCH), arr(int())),
		/** What the first look found of the batch's issues: the claims a second look checks. */
		claims: method(obj(OF_BATCH), arr(obj({ issue: int(), found: Judged }))),
		/** Takes `session`'s verdict; refused for an issue it was not given. `false`: it closed or a person decided meanwhile. */
		report: method(obj({ board: BoardId, session: SessionId, report: Report }), bool()),
		/**
		 * Puts a finding from outside triage among its results, for a person to decide on; refused while the issue is busy. A
		 * person's own verdict on it waits meanwhile: dismissing the finding brings it back; it goes when the issue does.
		 */
		found: method(obj({ ...OF_ISSUE, repo: str(), found: Judged })),
		/** Ends a batch: unreported issues go by `outcome`, verdicts that would close to a second look. Safe to repeat. */
		over: method(obj({ ...OF_BATCH, outcome: Outcome })),
		/** Marks one look's verdict to be applied (`applies.ts` does it); refused when it is not what the person saw. */
		apply: method(obj({ ...OF_ISSUE, look: Look, verdict: str<Verdict>(), comment: str(), defaultBranch: str() })),
		/** Keeps a person's own verdict and marks it to be applied; refused while the issue is busy or out of triage. */
		applyOwn: method(obj({ ...OF_ISSUE, own: Own, comment: str(), defaultBranch: str() })),
		applied: method(obj(OF_ISSUE)),
		notApplied: method(obj({ ...OF_ISSUE, problem: ApplyProblem })),
		dismiss: method(obj(OF_ISSUE)),
		/** Drops what a look at GitHub begun at `since` shows to be over; `open`: the issues it found. */
		seen: method(
			obj({
				board: BoardId,
				repo: str(),
				since: EpochMs,
				open: arr(obj({ number: int(), labels: arr(str()) })),
			}),
		),
		/** Forgets a board's issues; the loop lets go of its running sessions. Safe to repeat. */
		forget: method(obj({ board: BoardId })),
		/** Forgets a board that is gone, its models too. Safe to repeat. */
		clear: method(obj({ board: BoardId })),
	},
});

// Stored without the wire's bounds, which may change without a new version of the table.
const StoredJudged = nullable(
	obj({
		verdict: str<Verdict>(),
		evidence: str(),
		confidence: str<Confidence>(),
		question: opt(str()),
		duplicateOf: opt(int()),
		session: SessionId,
	}),
);
const StoredModel = nullable(
	obj({ provider: str<ProviderId>(), model: str<ModelId>(), thinking: str<ThinkingLevel>() }),
);

/**
 * One row per issue in triage. `batch`: the newest batch it was in. `comment`: what a person approved, word for word.
 * `since`: when a verdict on it was applied.
 */
const Issues = issueCrunchPlugin.table("triage-issues", {
	version: 1,
	columns: {
		board: BoardId,
		issue: int(),
		repo: str(),
		batch: BatchId,
		stage: str<TriageStage>(),
		first: json(StoredJudged, { version: 1 }),
		second: json(StoredJudged, { version: 1 }),
		trouble: str<Triaged["trouble"]>(),
		session: SessionId,
		// What it may hold grew by `own` in 0.3.0: a new value, not a new shape.
		chosen: str<Choice>(),
		comment: str(),
		problem: str<ApplyProblem>(),
		since: EpochMs,
	},
	key: ["board", "issue"],
	indexes: { by_stage: ["stage", "board", "issue"], by_batch: ["batch", "board", "issue"] },
});

/**
 * People's own verdicts, one row per issue that has one: a table of its own, so the issues' keeps the shape version 0.2.0
 * gave it and nobody's data migrates.
 */
const Owns = issueCrunchPlugin.table("triage-own", {
	version: 1,
	columns: {
		board: BoardId,
		issue: int(),
		own: json(obj({ verdict: str<OwnVerdict>(), evidence: str(), duplicateOf: opt(int()) }), { version: 1 }),
	},
	key: ["board", "issue"],
});

/** One row per batch, from the press until its session ended. */
const Batches = issueCrunchPlugin.table("triage-batches", {
	version: 1,
	columns: {
		batch: BatchId,
		board: BoardId,
		repo: str(),
		look: str<Look>(),
		attempt: int(),
		by: PersonId,
		issues: json(arr(int()), { version: 1 }),
		running: bool(),
		session: SessionId,
		before: str(),
		judge: str(),
		briefedAt: EpochMs,
		heardAt: EpochMs,
		remindedAt: EpochMs,
	},
	key: ["batch"],
	indexes: { by_board: ["board", "batch"], by_session: ["session", "batch"] },
});

/** One row per board that chose a model. */
const Models = issueCrunchPlugin.table("triage-models", {
	version: 1,
	columns: { board: BoardId, first: json(StoredModel, { version: 1 }), second: json(StoredModel, { version: 1 }) },
	key: ["board"],
});

/** A batch as it is queued. */
const QUEUED = {
	running: false,
	session: NO_SESSION,
	judge: "",
	briefedAt: NEVER,
	heardAt: NEVER,
	remindedAt: NEVER,
} as const;

/** What an issue has as it comes into triage. */
const UNJUDGED = {
	first: null,
	second: null,
	trouble: "none",
	session: NO_SESSION,
	chosen: "first",
	comment: "",
	problem: "none",
	since: NEVER,
} as const;

/** Serves `TriageStore` on `host`. */
export function serveTriageStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TriageStore, (_params, self) => {
		const issues = self.table(Issues);
		const owns = self.table(Owns);
		const batches = self.table(Batches);
		const models = self.table(Models);
		const ofBoard = (board: BoardId) =>
			query(Issues)
				.where((row) => eq(row.board, board))
				.orderBy((row) => row.issue);
		/** Batch `batch`'s issues, by `by_batch`. */
		const ofBatch = (batch: BatchId) => query(Issues).where((row) => eq(row.batch, batch));
		const forget = (board: BoardId, ctx: Parameters<typeof self.tx>[1], andModels: boolean) =>
			self.tx(async (tx) => {
				tx.deleteWhere(issues, (row) => eq(row.board, board));
				tx.deleteWhere(owns, (row) => eq(row.board, board));
				// A running batch has a session: the loop finds nothing left to report, archives it and ends the batch.
				tx.deleteWhere(batches, (row) => and(eq(row.board, board), eq(row.running, false)));
				if (andModels) tx.delete(models, { board });
				return null;
			}, ctx);
		return {
			issues: self.queries(
				issues,
				{
					map: ({ board, repo, issue, stage, first, second, trouble, session, chosen, comment, problem }) => ({
						board,
						repo,
						comment,
						triaged: { issue, stage, first, second, trouble, session, chosen, problem, own: null },
					}),
				},
				{
					// The key.
					ofBoard: ({ board }: { board: BoardId }) => ofBoard(board),
					// `by_stage`.
					applying: (_args: Record<never, never>) => query(Issues).where((row) => eq(row.stage, "applying")),
				},
			),
			owns: self.queries(
				owns,
				{ map: ({ issue, own }) => ({ issue, own }), reads: ["issue", "own"] },
				{
					// The key, both.
					ofBoard: ({ board }: { board: BoardId }) =>
						query(Owns)
							.where((row) => eq(row.board, board))
							.orderBy((row) => row.issue),
					one: ({ board, issue }: { board: BoardId; issue: number }) =>
						query(Owns).where((row) => and(eq(row.board, board), eq(row.issue, issue))),
				},
			),
			batches: self.queries(
				batches,
				{ map: (row) => row },
				// The key's order: the oldest first.
				{ all: (_args: Record<never, never>) => query(Batches).orderBy((row) => row.batch) },
			),
			models: self.queries(
				models,
				{ map: ({ first, second }) => ({ first, second }), reads: ["first", "second"] },
				{ one: ({ board }: { board: BoardId }) => query(Models).where((row) => eq(row.board, board)) },
			),
			setModel: ({ board, look, model }, ctx) =>
				self.tx(async (tx) => {
					const row = (await tx.get(models, { board })) ?? { board, first: null, second: null };
					tx.put(models, { ...row, [look]: model });
					return null;
				}, ctx),
			queue: ({ board, repo, by, issues: asked }, ctx) =>
				self.tx(async (tx) => {
					const free: typeof asked = [];
					for (const one of asked) {
						const row = await tx.get(issues, { board, issue: one.number });
						if (row === undefined || row.repo !== repo || !BUSY.has(row.stage)) free.push(one);
					}
					for (const numbers of batchesOf(free)) {
						const batch = uuidv7() as BatchId;
						const look = "first";
						tx.put(batches, { ...QUEUED, batch, board, repo, look, attempt: 1, by, issues: numbers, before: "" });
						for (const issue of numbers) {
							tx.delete(owns, { board, issue });
							tx.put(issues, { ...UNJUDGED, board, issue, repo, batch, stage: "queued" });
						}
					}
					return free.length;
				}, ctx),
			begin: ({ batch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(batches, { batch });
					if (row === undefined) return null;
					const queued = (await tx.page(issues, ofBatch(batch), ISSUES_MAX)).items;
					tx.update(batches, { batch }, { running: true });
					for (const { board, issue, stage } of queued) {
						if (stage === "queued") tx.update(issues, { board, issue }, { stage: "judging" });
					}
					return null;
				}, ctx),
			opened: ({ batch, session, judge }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(batches, { batch })) !== undefined) {
						tx.update(batches, { batch }, { session, judge, heardAt: epochNow() });
					}
					return null;
				}, ctx),
			briefed: ({ batch }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(batches, { batch })) !== undefined) {
						tx.update(batches, { batch }, { briefedAt: epochNow(), heardAt: epochNow() });
					}
					return null;
				}, ctx),
			reminded: ({ batch }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(batches, { batch })) !== undefined) {
						tx.update(batches, { batch }, { remindedAt: epochNow(), heardAt: epochNow() });
					}
					return null;
				}, ctx),
			unreported: ({ batch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(batches, { batch });
					const mine = (await tx.page(issues, ofBatch(batch), ISSUES_MAX)).items;
					return mine.filter((one) => isDue(one.stage, row?.look)).map(({ issue }) => issue);
				}, ctx),
			claims: ({ batch }, ctx) =>
				self.tx(async (tx) => {
					const mine = (await tx.page(issues, ofBatch(batch), ISSUES_MAX)).items;
					return mine.flatMap(({ issue, first }) => (first === null ? [] : [{ issue, found: first }]));
				}, ctx),
			report: ({ board, session, report: { issue, ...finding } }, ctx) =>
				self.tx(async (tx) => {
					const given = (
						await tx.page(
							batches,
							query(Batches).where((row) => eq(row.session, session)),
							BATCHES_MAX,
						)
					).items.find((one) => one.running && one.board === board && one.issues.includes(issue));
					if (given === undefined) {
						throw forbidden(
							`issue-crunch: this session was not given #${issue} on board ${board}, or its triage is over`,
							{ message: messages.message("notGiven", issue) },
						);
					}
					const { batch, look } = given;
					const row = await tx.get(issues, { board, issue });
					tx.update(batches, { batch }, { heardAt: epochNow() });
					// Until a person acts, a session may still correct itself.
					const open =
						row?.batch === batch &&
						row.chosen !== "own" &&
						(isDue(row.stage, look) || row.stage === "judged" || row.stage === "checking");
					if (!open) return false;
					const judged = { ...finding, session };
					tx.update(
						issues,
						{ board, issue },
						look === "first"
							? { first: judged, stage: closes(finding.verdict) ? "checking" : "judged" }
							: { second: judged, stage: "judged" },
					);
					return true;
				}, ctx),
			found: ({ board, issue, repo, found }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(issues, { board, issue });
					if (row !== undefined && BUSY.has(row.stage)) {
						throw forbidden(`issue-crunch: #${issue} is still being worked on`, {
							message: messages.message("stillBusy", issue),
						});
					}
					// Of no batch: no session of triage judged it.
					const batch = "" as BatchId;
					tx.put(issues, { ...UNJUDGED, board, issue, repo, batch, stage: "judged", first: found });
					return null;
				}, ctx),
			over: ({ batch, outcome }, ctx) =>
				self.tx(async (tx) => {
					const ended = await tx.get(batches, { batch });
					if (ended === undefined) return null;
					const mine = (await tx.page(issues, ofBatch(batch), ISSUES_MAX)).items;
					const { board, repo, look, by, session, judge, before } = ended;
					const next = (numbers: number[], more: { look: Look; attempt: number; before: string }) => {
						const id = uuidv7() as BatchId;
						tx.put(batches, { ...QUEUED, ...more, batch: id, board, repo, by, issues: numbers });
						return id;
					};
					const due = mine.filter((one) => isDue(one.stage, look)).map(({ issue }) => issue);
					if (due.length > 0) {
						if (outcome === "retry") {
							// A second look keeps away from the first look's model, a first one from the model that failed.
							const id = next(due, { look, attempt: 2, before: look === "first" ? judge : before });
							const stage = look === "first" ? "queued" : "checking";
							for (const issue of due) tx.update(issues, { board, issue }, { batch: id, stage });
						} else {
							const trouble = outcome === "failed" ? "failed" : "stalled";
							// Without its second look a verdict still stands: the board says that nobody checked it.
							const stage = look === "first" ? trouble : "judged";
							for (const issue of due) tx.update(issues, { board, issue }, { stage, trouble, session });
						}
					}
					if (look === "first") {
						const closing = mine.filter(({ stage }) => stage === "checking").map(({ issue }) => issue);
						if (closing.length > 0) {
							const id = next(closing, { look: "second", attempt: 1, before: judge });
							for (const issue of closing) tx.update(issues, { board, issue }, { batch: id });
						}
					}
					tx.delete(batches, { batch });
					return null;
				}, ctx),
			apply: ({ board, issue, look, verdict, comment, defaultBranch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(issues, { board, issue });
					const found = row?.[look] ?? null;
					const effect = effectOf(verdict);
					if (
						row?.stage !== "judged" ||
						// A person's own verdict stands in for the agents'.
						row.chosen === "own" ||
						found?.verdict !== verdict ||
						effect.kind === "none" ||
						commentOf(found, defaultBranch) !== comment
					) {
						throw forbidden(`issue-crunch: #${issue}'s verdict is not the one shown any more`, {
							message: messages.message("verdictChanged"),
						});
					}
					tx.update(issues, { board, issue }, pressed(effect, look, comment));
					return null;
				}, ctx),
			applyOwn: ({ board, issue, own, comment, defaultBranch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(issues, { board, issue });
					if (row !== undefined && BUSY.has(row.stage)) {
						throw forbidden(`issue-crunch: #${issue} is still being worked on`, {
							message: messages.message("stillBusy", issue),
						});
					}
					// Applied meanwhile, or dismissed, or closed: there is no result left to change.
					if (row === undefined || row.stage === "applied") {
						throw forbidden(`issue-crunch: #${issue} has no triage result`, {
							message: messages.message("noResult", issue),
						});
					}
					if (commentOf(own, defaultBranch) !== comment) {
						throw forbidden(`issue-crunch: #${issue}'s comment is not the one shown any more`, {
							message: messages.message("verdictChanged"),
						});
					}
					tx.put(owns, { board, issue, own });
					tx.update(issues, { board, issue }, pressed(effectOf(own.verdict), "own", comment));
					return null;
				}, ctx),
			applied: ({ board, issue }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(issues, { board, issue }))?.stage === "applying") {
						tx.update(issues, { board, issue }, { stage: "applied", since: epochNow() });
					}
					return null;
				}, ctx),
			notApplied: ({ board, issue, problem }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(issues, { board, issue }))?.stage === "applying") {
						tx.update(issues, { board, issue }, { stage: "judged", problem });
					}
					return null;
				}, ctx),
			dismiss: ({ board, issue }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(issues, { board, issue });
					if (row !== undefined && BUSY.has(row.stage)) {
						throw forbidden(`issue-crunch: #${issue} is still being worked on`, {
							message: messages.message("stillBusy", issue),
						});
					}
					if (row !== undefined && row.chosen !== "own" && (await tx.get(owns, { board, issue })) !== undefined) {
						const back = { stage: "applied", chosen: "own", since: epochNow() } as const;
						tx.put(issues, { ...row, ...UNJUDGED, ...back });
						return null;
					}
					tx.delete(issues, { board, issue });
					tx.delete(owns, { board, issue });
					return null;
				}, ctx),
			seen: ({ board, repo, since, open }, ctx) =>
				self.tx(async (tx) => {
					const labels = new Map(open.map((one) => [one.number, one.labels]));
					for (const row of (await tx.page(issues, ofBoard(board), ISSUES_MAX)).items) {
						const now = labels.get(row.issue);
						const at = { board, issue: row.issue };
						const found = row.chosen === "own" ? (await tx.get(owns, at))?.own : row[row.chosen];
						const noted = row.chosen === "own" && found?.evidence !== "";
						const over =
							row.repo !== repo ||
							now === undefined ||
							// Applied before this look began, or in the very millisecond, so it shows what became of it.
							(row.stage === "applied" && row.since <= since && !stays(found?.verdict, noted, now));
						if (!over) continue;
						tx.delete(issues, at);
						tx.delete(owns, at);
					}
					return null;
				}, ctx),
			forget: ({ board }, ctx) => forget(board, ctx, false),
			clear: ({ board }, ctx) => forget(board, ctx, true),
		};
	});
}

/** Whether an issue at `stage` in a batch of look `look` still waits for that look's verdict. */
function isDue(stage: TriageStage, look: Look | undefined): boolean {
	return look === "second" ? stage === "checking" : stage === "judging" || stage === "queued";
}

/** What a press to apply writes on an issue: done at once when GitHub has no part in it, else left to `applies.ts`. */
function pressed(effect: Effect, chosen: Choice, comment: string) {
	return effect.kind === "remember"
		? ({ stage: "applied", chosen, problem: "none", since: epochNow() } as const)
		: ({ stage: "applying", chosen, comment, problem: "none" } as const);
}

/**
 * Whether an applied verdict stays on the board, its issue now carrying `labels`: one that waits for a person, or has a
 * person's note (`noted`), until its label is taken off on GitHub.
 */
function stays(verdict: Verdict | undefined, noted: boolean, labels: readonly string[]): boolean {
	if (verdict === undefined) return false;
	const effect = effectOf(verdict);
	if (effect.kind === "remember") return true;
	return effect.kind === "label" && (noted || keptAs(verdict) !== undefined) && labels.includes(effect.label);
}
