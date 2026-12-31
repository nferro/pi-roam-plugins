// Merging on the board's page: the button, the question it opens in place with all that speaks against the merge, and what came
// of a press. What may be merged and what speaks against it is `merge-rules.ts`'s to say, here and on the server alike; the
// press sends along what the person saw, so nothing else can be merged.
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { use, useState } from "react";
import styles from "./board.module.css";
import { CodingContext } from "./coding-view.tsx";
import type { MergePress } from "./contract.ts";
import { type Against, isSamePress, pressOf } from "./merge-rules.ts";
import { messages } from "./messages.ts";
import { mergeBarOf, pressProblemOf } from "./row-lines.ts";
import { ACTIVE } from "./runs.ts";
import type { PullRow } from "./sections.ts";

/** What a press on Merge would say now. `undefined`: it can't be merged. */
function pressNow(row: PullRow): MergePress | undefined {
	const { pull, head, review, run, merge } = row;
	if (head === undefined || (merge !== undefined && merge.stage !== "refused")) return undefined;
	const bar = mergeBarOf(row);
	// While GitHub works it out a person may press already: the server waits for it.
	if (bar !== undefined && bar !== "unknown") return undefined;
	return pressOf(pull.number, { ...pull, ...head }, review, run !== undefined && ACTIVE.has(run.stage));
}

/** The way to merge a pull request, for those who may: a button, then the question. */
export function MergeButton({ row }: { readonly row: PullRow }) {
	const board = use(CodingContext);
	const [asked, setAsked] = useState<MergePress>();
	const { t } = useMessages(messages);
	const now = pressNow(row);
	if (board?.held.can.merge === undefined || now === undefined) return null;
	if (asked !== undefined) {
		return (
			<Question
				asked={asked}
				now={now}
				byHand={row.review?.report?.byHand.trim() ?? ""}
				onAgain={() => setAsked(now)}
				onClose={() => setAsked(undefined)}
			/>
		);
	}
	return (
		<Button
			hierarchy={now.against.length === 0 ? "primary" : "secondary"}
			aria-label={t("mergeLabel", now.pull)}
			onClick={() => setAsked(now)}
		>
			{t("merge")}
		</Button>
	);
}

/** The question before a merge. It stays about what was `asked`: once that is not what there is `now`, it has to be asked anew. */
function Question({
	asked,
	now,
	byHand,
	onAgain,
	onClose,
}: {
	readonly asked: MergePress;
	readonly now: MergePress;
	/** What the reviewer suggests to try (`""`: nothing). */
	readonly byHand: string;
	readonly onAgain: () => void;
	readonly onClose: () => void;
}) {
	const { held } = use(CodingContext)!;
	const merge = held.can.merge;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const { pull, head, base, against, skipped } = asked;
	const same = isSamePress(asked, now);
	const press = async () => {
		const answer = await action.run((ctx) => merge?.mergePull(asked, ctx));
		if (answer.kind === "done") onClose();
	};
	return (
		<fieldset className={styles.question} data-merge-question={pull}>
			<legend>{t("mergeAsk", pull, base)}</legend>
			{against.length > 0 && (
				<ul data-merge-against={against.join(" ")}>
					{against.map((one: Against) => (
						<li key={one}>{t(`against_${one}`)}</li>
					))}
				</ul>
			)}
			{byHand !== "" && (
				<p className={styles.evidence} data-merge-by-hand>
					{t("mergeByHand")} {byHand}
				</p>
			)}
			{skipped.length > 0 && (
				<p data-merge-skipped={skipped.length}>
					{t("mergeSkipped")} {skipped.join(", ")}
				</p>
			)}
			<p className={styles.quiet}>{t("mergeWhat", head.slice(0, 7))}</p>
			{!same && <p className={styles.problem}>{t("mergeChanged")}</p>}
			<ErrorLine text={action.error} />
			<div className={styles.controls}>
				{same ? (
					<Button pending={action.pending} onClick={press}>
						{t(against.length > 0 ? "mergeAnyway" : "merge")}
					</Button>
				) : (
					<Button hierarchy="secondary" onClick={onAgain}>
						{t("lookAgain")}
					</Button>
				)}
				{/* The press that opened the question took its button away: the focus goes on here, not on the merge. */}
				<Button hierarchy="secondary" autoFocus disabled={action.pending} onClick={onClose}>
					{t("cancel")}
				</Button>
			</div>
		</fieldset>
	);
}

/** What became of the last press, or what GitHub has against a merge. */
export function MergeNote({ row }: { readonly row: PullRow }) {
	const { head, merge, stage } = row;
	const { t } = useMessages(messages);
	if (merge !== undefined && merge.stage !== "refused") {
		return <p className={styles.quiet}>{t(`merge_${merge.stage}`)}</p>;
	}
	const problem = pressProblemOf(row);
	return (
		<>
			{head?.unclear === true && <p className={styles.said}>{t("checksUnclear")}</p>}
			{stage === "barred" &&
				(head?.merge === "blocked" || head?.merge === "behind" || head?.merge === "unstable") && (
					<p className={styles.said}>{t(`barred_${head.merge}`)}</p>
				)}
			{problem !== undefined && (
				<p className={styles.problem} data-merge-problem={problem}>
					{t(`mergeProblem_${problem}`)} {merge?.detail}
				</p>
			)}
		</>
	);
}
