// A pull request's review on the board's page: how far it is, what was found, and what a person may do about it: have it
// reviewed, send it back to its agent, or merge it (`merge-view.tsx`). The reviewer's and the author's words are other agents'
// and are shown as plain text.
import { Button, Field, Form, Stack, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { use, useState } from "react";
import styles from "./board.module.css";
import { CodingContext } from "./coding-view.tsx";
import { CommandOutput } from "./command-output.tsx";
import type { Answer, Answered, ReviewFinding, ReviewReport, ShownReview } from "./contract.ts";
import { Fold } from "./fold.tsx";
import { MergeButton, MergeNote } from "./merge-view.tsx";
import { messages } from "./messages.ts";
import { OpenSession } from "./open-session.tsx";
import { mayAsk, mayNote, shownReviewOf } from "./reviews.ts";
import { factsOfRow, reviewLineOf, sendBackLineOf } from "./row-lines.ts";
import type { PullRow } from "./sections.ts";

/** Under a pull request's title: its review, and all a person may do with it. */
export function PullPart({ row }: { readonly row: PullRow }) {
	const board = use(CodingContext);
	const { t } = useMessages(messages);
	if (board === undefined) return null;
	const { pull, review, run, stage } = row;
	const facts = factsOfRow(row);
	const sendBack = sendBackLineOf(row);
	// Nothing more is started on one that is being merged.
	const may = board.held.can.code !== undefined && facts !== undefined && stage !== "merging";
	return (
		<>
			<ReviewLine row={row} />
			<Answers answers={review?.answers.filter(({ to }) => to !== "findings") ?? []} />
			{review?.report != null && (
				<Report report={review.report} answers={review.answers.filter(({ to }) => to === "findings")} />
			)}
			{review?.before != null && <Before before={review.before} />}
			<MergeNote row={row} />
			<div className={styles.controls}>
				<MergeButton row={row} />
				{may && board.canQueue && mayAsk(review, facts, run?.stage) && (
					<ReviewButton pull={pull.number} again={review?.stage === "failed"} />
				)}
				{run !== undefined && <OpenSession held={board.held} session={run.session} label={t("openSession")} />}
				{review !== undefined && (
					<OpenSession
						held={board.held}
						session={review.stage === "reviewed" ? (review.report?.session ?? review.session) : review.session}
						label={t("openReview")}
					/>
				)}
			</div>
			{may && mayNote(review, facts, run) && (
				<Fold title={t("sendBackWith")}>
					<SendBack pull={pull.number} why="note" read={shownReviewOf(review)} />
				</Fold>
			)}
			{may && sendBack !== undefined && (
				<SendBack
					pull={pull.number}
					why={sendBack === "sendBack_ended" ? "ended" : "often"}
					read={shownReviewOf(review)}
				/>
			)}
		</>
	);
}

/** How far the review is, in one line, or why there is none. */
function ReviewLine({ row }: { readonly row: PullRow }) {
	const { t } = useMessages(messages);
	const line = reviewLineOf(row);
	if (line === undefined) return null;
	if (line !== "failed") {
		return <p className={line === "review_outdated" ? styles.said : styles.quiet}>{t(line)}</p>;
	}
	const trouble = row.review?.trouble;
	return trouble == null ? null : (
		<>
			<p className={styles.said}>{t(`reviewTrouble_${trouble.step}`)}</p>
			<CommandOutput text={trouble.detail} />
		</>
	);
}

/** What the pull request's agent said of what it came back for, each named by that. */
function Answers({ answers }: { readonly answers: readonly Answer[] }) {
	const { t } = useMessages(messages);
	return answers.map(({ to, text }) => (
		<p key={`${to} ${text}`} className={styles.said} data-answer={to}>
			<strong>{t(to === "findings" ? "review_answers" : `review_answer_${to}`)}</strong> {text}
		</p>
	));
}

/** An older report with what the pull request's agent answered to it, a press away: the newer one is what counts. */
function Before({ before: { report, answer } }: { readonly before: Answered }) {
	const { t } = useMessages(messages);
	return (
		<Fold title={t("review_before")}>
			<div className={styles.review}>
				<Findings findings={report.findings} />
				<Answers answers={[{ to: "findings", text: answer }]} />
			</div>
		</Fold>
	);
}

/** The newest report: what blocks the pull request in the open, the rest a press away. `answers`: its agent's, to this one. */
function Report({ report, answers }: { readonly report: ReviewReport; readonly answers: readonly Answer[] }) {
	const { t } = useMessages(messages);
	const { findings, checked, byHand } = report;
	const blocking = findings.filter(({ kind }) => kind === "blocking");
	const remarks = findings.filter(({ kind }) => kind === "remark");
	return (
		<div className={styles.review} data-review={report.head}>
			{blocking.length === 0 ? (
				<p>{t("review_clean")}</p>
			) : (
				<>
					<p>
						<strong>{t("review_blocking", blocking.length)}</strong>
					</p>
					<Findings findings={blocking} />
				</>
			)}
			{byHand.trim() !== "" && (
				<p className={styles.evidence}>
					<strong>{t("review_byHand")}</strong> {byHand}
				</p>
			)}
			<Answers answers={answers} />
			{remarks.length > 0 && (
				<Fold title={t("review_remarks", remarks.length)}>
					<Findings findings={remarks} />
				</Fold>
			)}
			<Fold title={t("review_checked")}>
				<p className={styles.evidence}>{checked}</p>
			</Fold>
		</div>
	);
}

function Findings({ findings }: { readonly findings: readonly ReviewFinding[] }) {
	const { t } = useMessages(messages);
	return (
		<ul>
			{findings.map((finding) => {
				const { file, line, wrong, shown } = finding;
				return (
					<li key={JSON.stringify(finding)}>
						{file !== undefined && (
							<p className={styles.where}>
								{file}
								{line !== undefined && `:${line}`}
							</p>
						)}
						<p className={styles.evidence}>{wrong}</p>
						<p className={styles.quiet}>
							{t("review_shown")} {shown}
						</p>
					</li>
				);
			})}
		</ul>
	);
}

function ReviewButton({ pull, again }: { readonly pull: number; readonly again: boolean }) {
	const { held } = use(CodingContext)!;
	const code = held.can.code;
	const action = useAction(held);
	const { t } = useMessages(messages);
	return (
		<>
			<Button
				hierarchy="secondary"
				aria-label={again ? undefined : t("reviewLabel", pull)}
				pending={action.pending}
				onClick={() => action.run((ctx) => code?.reviewPull({ pull }, ctx))}
			>
				{t(again ? "reviewAgain" : "review")}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}

/** The longest note the server takes. */
const NOTE_MAX = 10_000;

/**
 * Sends a pull request back to its agent. `ended`: that stopped on the way, rather than having been sent it twice. `read`: the
 * review that is shown above.
 */
function SendBack({
	pull,
	why,
	read,
}: {
	readonly pull: number;
	/** It waits as its agent `ended`, or as it went back `often` enough; or only a person's `note` sends it. */
	readonly why: "ended" | "often" | "note";
	readonly read: ShownReview | null;
}) {
	const { held } = use(CodingContext)!;
	const code = held.can.code;
	const action = useAction(held);
	const [note, setNote] = useState("");
	const { t } = useMessages(messages);
	return (
		<Form
			onFormSubmit={() => void action.run((ctx) => code?.sendBack({ pull, note: note.trim(), review: read }, ctx))}
			data-send-back={pull}
		>
			<Stack align="stretch" gap="small">
				<p className={styles.said}>{t(`sendBack_${why}`)}</p>
				<Field.Root name="note">
					<Field.Label>{t(why === "note" ? "sendBackWhat" : "sendBackNote")}</Field.Label>
					<TextArea rows={2} maxLength={NOTE_MAX} value={note} onValueChange={setNote} />
				</Field.Root>
				<ErrorLine text={action.error} />
				<div>
					<Button
						type="submit"
						hierarchy="secondary"
						pending={action.pending}
						disabled={why === "note" && note.trim() === ""}
					>
						{t(why === "note" ? "sendBackOnce" : "sendBack")}
					</Button>
				</div>
			</Stack>
		</Form>
	);
}
