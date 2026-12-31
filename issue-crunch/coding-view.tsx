// Coding agents on the board: what a row says and offers while an agent builds its issue, asks something or ended badly, how
// an issue is queued, and the queue's own notes. The rows are `board-view.tsx`'s; which list one is in is `sections.ts`'s.
import { Button, Field, Form, Stack, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, type Held, namedContext, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, use, useState } from "react";
import styles from "./board.module.css";
import { baseOf } from "./branches.ts";
import { CommandOutput } from "./command-output.tsx";
import type { BoardKind, CodeReport, Queue as QueueState, Run, Snapshot, Trouble } from "./contract.ts";
import { messages } from "./messages.ts";
import { useNow } from "./now.ts";
import { OpenSession } from "./open-session.tsx";
import { RemainsNote, ThrowAwayRun } from "./remains-view.tsx";
import { queuedLineOf } from "./row-lines.ts";
import type { Row } from "./sections.ts";

/** The board as its view holds it, with what coding reads of it. */
type HeldBoard = Held<(typeof BoardKind)["contract"], readonly ["repo", "runs", "remains"]>;

/** The board the rows below belong to. `canQueue`: it says where agents work. */
type Coding = { readonly held: HeldBoard; readonly snapshot: Snapshot; readonly canQueue: boolean };

/** None: the rows only show. */
export const CodingContext = namedContext<Coding | undefined>("issue-crunch.coding", undefined);

/** From when on a row says how long its agent has been working. */
const LONG_MS = 3 * 60 * 60_000;

/** What a person may do with the runs, and doing it: one press at a time, its refusal beside it. */
function useCode() {
	const coding = use(CodingContext)!;
	return { ...coding, code: coding.held.can.code, action: useAction(coding.held) };
}

/** That the queue is paused, and what left it by itself, above the lists. */
export function QueueNotes({
	held,
	queue: { paused, left },
}: {
	readonly held: HeldBoard;
	readonly queue: QueueState;
}) {
	const code = held.can.code;
	const action = useAction(held);
	const { t } = useMessages(messages);
	if (paused === 0 && left.length === 0) return null;
	return (
		<>
			{paused !== 0 && (
				<div className={styles.frozen} data-queue-paused={paused}>
					<p className={styles.fill}>{t("paused", paused)}</p>
					{code !== undefined && (
						<Button
							hierarchy="secondary"
							pending={action.pending}
							onClick={() => action.run((ctx) => code.resumeQueue({}, ctx))}
						>
							{t("resume")}
						</Button>
					)}
				</div>
			)}
			{left.length > 0 && (
				<div className={styles.frozen} data-queue-left={left.length}>
					<p className={styles.fill}>
						{t("leftQueue")} {left.map(({ issue, why }) => t(`left_${why}`, issue)).join(" ")}
					</p>
					{code !== undefined && (
						<Button
							hierarchy="secondary"
							pending={action.pending}
							onClick={() => action.run((ctx) => code.dismissLeft({}, ctx))}
						>
							{t("dismiss")}
						</Button>
					)}
				</div>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}

/** Queues a ready issue, for those who may, once the board says where agents work. */
export function QueueButton({ row }: { readonly row: Row }) {
	const coding = use(CodingContext);
	if (coding === undefined || row.kind !== "issue" || row.stage !== "ready") return null;
	if (!coding.canQueue || coding.held.can.code === undefined) return null;
	return <Queue issue={row.issue.number} again={row.run !== undefined} />;
}

function Queue({ issue, again }: { readonly issue: number; readonly again: boolean }) {
	const { code, action } = useCode();
	const { t } = useMessages(messages);
	return (
		<>
			<Button
				hierarchy="secondary"
				aria-label={again ? undefined : t("queueLabel", issue)}
				pending={action.pending}
				onClick={() => action.run((ctx) => code?.queueIssue({ issue }, ctx))}
			>
				{t(again ? "queueAgain" : "queue")}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}

/** Under a row's title: how far its agent is and what that asks for; on a ready issue, what it would build on. */
export function RunPart({ row }: { readonly row: Row }) {
	const coding = use(CodingContext);
	const { t } = useMessages(messages);
	if (coding === undefined) return null;
	const { run } = row;
	const base =
		row.kind === "issue" && (row.stage === "ready" || row.stage === "queued")
			? baseOf(coding.snapshot, row.issue.number)
			: (run?.base ?? "");
	const other = base !== "" && base !== coding.snapshot.defaultBranch;
	// Without a place to work nobody queues it, so what it would build on is no news.
	const shown = row.stage !== "ready" || coding.canQueue;
	return (
		<>
			{row.kind === "issue" && other && shown && <Line>{t("buildsOn", base)}</Line>}
			{run !== undefined && <RunState run={run} row={row} />}
		</>
	);
}

function RunState({ run, row }: { readonly run: Run; readonly row: Row }) {
	const { held } = useCode();
	const { t } = useMessages(messages);
	switch (row.stage) {
		case "queued":
			return <Queued run={run} />;
		case "preparing":
			return (
				<>
					<Line>{t("run_preparing")}</Line>
					<Actions run={run} end="stopRun" />
				</>
			);
		case "working":
			return <Working run={run} />;
		case "waiting":
			return (
				<>
					{run.report !== null && <Asked report={run.report} />}
					<Answer run={run} />
					<Actions run={run} end="stopRun" />
				</>
			);
		case "runFailed":
		case "stalled":
			return (
				<>
					{run.trouble === null ? (
						<p className={styles.said}>{t("run_stalled")}</p>
					) : (
						<Broken trouble={run.trouble} />
					)}
					<Where run={run} />
					<RemainsNote held={held} issue={run.issue} />
					<Actions run={run} end="dismissRun" again />
				</>
			);
		default:
			return <Behind run={run} row={row} />;
	}
}

/** A queued run, with its way around the queue. */
function Queued({ run }: { readonly run: Run }) {
	const { issue, halting } = run;
	const { held, code, action } = useCode();
	const { t } = useMessages(messages);
	const first = held.data.runs.find(({ stage }) => stage === "queued")?.issue === issue;
	const line = queuedLineOf(run);
	return (
		<>
			{line !== undefined && <Line>{t(line)}</Line>}
			{halting && <Line>{t("run_halting")}</Line>}
			{code !== undefined && (
				<div className={styles.controls}>
					{!first && (
						<Button
							hierarchy="secondary"
							disabled={action.pending}
							onClick={() => action.run((ctx) => code.moveToTop({ issue }, ctx))}
						>
							{t("moveToTop")}
						</Button>
					)}
					<Button
						hierarchy="secondary"
						disabled={action.pending}
						onClick={() => action.run((ctx) => code.removeFromQueue({ issue }, ctx))}
					>
						{t("removeFromQueue")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}

function Working({ run }: { readonly run: Run }) {
	const { snapshot } = useCode();
	const { t } = useMessages(messages);
	const now = useNow();
	const minutes = Math.floor((now - run.since) / 60_000);
	const open = snapshot.issues.some(({ number }) => number === run.issue);
	return (
		<>
			{now - run.since >= LONG_MS && <Line>{t("run_workingLong", Math.floor(minutes / 60), minutes % 60)}</Line>}
			{!open && <Line>{t("run_closed")}</Line>}
			<Actions run={run} end="stopRun" />
		</>
	);
}

/** What an agent asks, or what is in its way. */
function Asked({ report: { blocker, question, options = [], pick } }: { readonly report: CodeReport }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.said}>
			{blocker !== undefined && (
				<p>
					<strong>{t("run_blocked")}</strong> {blocker}
				</p>
			)}
			{question !== undefined && <p>{question}</p>}
			{options.length > 0 && (
				<ul>
					{options.map((option) => (
						<li key={option}>{option}</li>
					))}
				</ul>
			)}
			{pick !== undefined && (
				<p>
					<strong>{t("run_pick")}</strong> {pick}
				</p>
			)}
		</div>
	);
}

/** The longest answer the server takes. */
const ANSWER_MAX = 10_000;

/**
 * The way to answer what an agent asks. An answer is for the question a person read: once they began to write, another one that
 * comes in its place has to be read first.
 */
function Answer({ run: { issue, since, report } }: { readonly run: Run }) {
	const { code, action } = useCode();
	const [answer, setAnswer] = useState("");
	const asks = JSON.stringify(report);
	const [read, setRead] = useState(asks);
	const { t } = useMessages(messages);
	if (code === undefined) return null;
	const begun = answer.trim() !== "";
	const isOther = begun && read !== asks;
	const write = (words: string) => {
		if (!begun) setRead(asks);
		setAnswer(words);
	};
	const send = () => {
		if (begun && !isOther) void action.run((ctx) => code.answerRun({ issue, answer: answer.trim(), since }, ctx));
	};
	return (
		<Form onFormSubmit={send} data-run-answer={issue}>
			<Stack align="stretch" gap="small">
				<Field.Root name="answer">
					<Field.Label>{t("answer")}</Field.Label>
					<TextArea rows={3} maxLength={ANSWER_MAX} value={answer} onValueChange={write} />
					<Field.Description>{t("answerHint")}</Field.Description>
				</Field.Root>
				{isOther && <p className={styles.problem}>{t("answerOther")}</p>}
				<ErrorLine text={action.error} />
				<div>
					{/* Each its own: one button that becomes the other under the press would send at once. */}
					{isOther ? (
						<Button key="read" hierarchy="secondary" onClick={() => setRead(asks)}>
							{t("answerAnew")}
						</Button>
					) : (
						<Button key="send" type="submit" pending={action.pending} disabled={!begun}>
							{t("sendAnswer")}
						</Button>
					)}
				</div>
			</Stack>
		</Form>
	);
}

/** Why a run failed, with the end of what its command said. */
function Broken({ trouble: { step, detail } }: { readonly trouble: Trouble }) {
	const { t } = useMessages(messages);
	return (
		<>
			<p className={styles.said}>{t(`trouble_${step}`)}</p>
			<CommandOutput text={detail} />
		</>
	);
}

/** What an agent left behind on a row that is not its own: the pull request it opened, or work a person stopped. */
function Behind({ run, row }: { readonly run: Run; readonly row: Row }) {
	const { held } = useCode();
	const { t } = useMessages(messages);
	const { report } = run;
	if (row.kind === "pull") {
		return (
			<>
				{report?.checked !== undefined && (
					<p className={styles.said}>
						<strong>{t("run_checked")}</strong> {report.checked}
					</p>
				)}
				{report?.toCheck !== undefined && (
					<p className={styles.said}>
						<strong>{t("run_toCheck")}</strong> {report.toCheck}
					</p>
				)}
			</>
		);
	}
	return (
		<>
			<Line>{report?.pull === undefined ? t("run_stopped") : t("run_opened", report.pull)}</Line>
			<Where run={run} />
			<RemainsNote held={held} issue={run.issue} />
			<div className={styles.controls}>
				<OpenSession held={held} session={run.session} label={t("openSession")} />
				<ThrowAwayRun held={held} issue={run.issue} />
			</div>
		</>
	);
}

function Where({ run: { worktree } }: { readonly run: Run }) {
	const { t } = useMessages(messages);
	return worktree === "" ? null : <Line>{t("run_worktree", worktree)}</Line>;
}

/** What can be done with a run: `end` ends it; `again`: one that ended badly is queued once more, or thrown away. */
function Actions({
	run: { issue, session },
	end,
	again = false,
}: {
	readonly run: Run;
	readonly end: "stopRun" | "dismissRun";
	readonly again?: boolean;
}) {
	const { held, code, action } = useCode();
	const { t } = useMessages(messages);
	return (
		<div className={styles.controls}>
			{again && code !== undefined && <Queue issue={issue} again />}
			<OpenSession held={held} session={session} label={t("openSession")} />
			{code !== undefined && (
				<Button
					hierarchy="secondary"
					pending={action.pending}
					onClick={() => action.run((ctx) => code.stopRun({ issue }, ctx))}
				>
					{t(end)}
				</Button>
			)}
			{again && <ThrowAwayRun held={held} issue={issue} />}
			<ErrorLine text={action.error} />
		</div>
	);
}

function Line({ children }: { readonly children: ReactNode }) {
	return <p className={styles.quiet}>{children}</p>;
}
