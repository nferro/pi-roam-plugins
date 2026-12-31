// Triage on the board: picking issues to judge, and what the agents found, each verdict with what applying it would do. A
// close shows the very comment it posts (`commentOf`), which the press sends along, so nothing else can be posted.
import { Button, Checkbox, Chip, CopyButton, Heading } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type Held, namedContext, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { use, useMemo, useState } from "react";
import { PICKED_MAX } from "./batches.ts";
import styles from "./board.module.css";
import {
	type BoardKind,
	BUSY,
	type Judged,
	type Look,
	type Own,
	type Run,
	type Snapshot,
	type Triaged,
} from "./contract.ts";
import { GitHubLink } from "./github-link.tsx";
import { messages } from "./messages.ts";
import { OpenSession } from "./open-session.tsx";
import { OwnVerdictForm } from "./own-verdict.tsx";
import { resultsText, WITH_RESULT } from "./results-text.ts";
import { ACTIVE } from "./runs.ts";
import { type Row, rowsOf } from "./sections.ts";
import { Comment, useApplyWords } from "./verdict-effect.tsx";
import { agree, commentOf, effectOf, type Verdict } from "./verdicts.ts";

/** The board as its view holds it, with what triage reads of it. */
type HeldBoard = Held<(typeof BoardKind)["contract"], readonly ["repo", "snapshot", "freshness", "triaged"]>;

/** Which issues are picked for triage, while someone picks. */
export type Picking = {
	readonly active: boolean;
	readonly picked: ReadonlySet<number>;
	/** Whether an issue can be picked: it is a row of the board, and neither triage nor a coding agent is at work on it. */
	readonly can: (issue: number) => boolean;
	/** Whether no more can be picked. */
	readonly full: boolean;
	readonly begin: () => void;
	readonly end: () => void;
	/** Picks `issues`, as many as there is room for, or lets go of them. */
	readonly set: (issues: readonly number[], on: boolean) => void;
};

/** The picking the rows and headings below take part in; none: nobody picks. */
export const PickContext = namedContext<Picking | undefined>("issue-crunch.picking", undefined);

export function usePicking(snapshot: Snapshot | null, triaged: readonly Triaged[], runs: readonly Run[]): Picking {
	const [chosen, setChosen] = useState<ReadonlySet<number>>();
	const free = useMemo(() => {
		const busy = new Set([
			...triaged.filter(({ stage }) => BUSY.has(stage)).map(({ issue }) => issue),
			...runs.filter(({ stage }) => ACTIVE.has(stage)).map(({ issue }) => issue),
		]);
		const rows = snapshot === null ? [] : rowsOf(snapshot);
		return new Set(
			rows.flatMap((row) => (row.kind === "issue" && !busy.has(row.issue.number) ? row.issue.number : [])),
		);
	}, [snapshot, triaged, runs]);
	return useMemo(() => {
		// One that closed, or that someone else sent to triage, is picked no more.
		const picked = new Set([...(chosen ?? [])].filter((issue) => free.has(issue)));
		return {
			active: chosen !== undefined,
			picked,
			can: (issue) => free.has(issue),
			full: picked.size >= PICKED_MAX,
			begin: () => setChosen(new Set()),
			end: () => setChosen(undefined),
			set: (issues, on) => {
				const next = new Set(picked);
				for (const issue of issues) {
					if (!on) next.delete(issue);
					else if (free.has(issue) && next.size < PICKED_MAX) next.add(issue);
				}
				setChosen(next);
			},
		};
	}, [chosen, free]);
}

/** An issue row's checkbox, while someone picks. */
export function RowPick({ row }: { readonly row: Row }) {
	const picking = use(PickContext);
	const { t } = useMessages(messages);
	if (picking === undefined || row.kind !== "issue") return null;
	const { number, title } = row.issue;
	const on = picking.picked.has(number);
	return (
		<Checkbox.Root
			aria-label={t("pick", number, title)}
			checked={on}
			disabled={!picking.can(number) || (picking.full && !on)}
			onCheckedChange={(checked) => picking.set([number], checked)}
		>
			<Checkbox.Indicator />
		</Checkbox.Root>
	);
}

/** A list's checkbox, for all its issues that can be picked; none for a list without any. */
export function ListPick({ list, rows }: { readonly list: string; readonly rows: readonly Row[] }) {
	const picking = use(PickContext);
	const { t } = useMessages(messages);
	if (picking === undefined) return null;
	const issues = rows.flatMap((row) =>
		row.kind === "issue" && picking.can(row.issue.number) ? row.issue.number : [],
	);
	if (issues.length === 0) return null;
	const on = issues.filter((issue) => picking.picked.has(issue)).length;
	return (
		<Checkbox.Root
			aria-label={t("pickAll", list)}
			checked={on === issues.length}
			indeterminate={on > 0 && on < issues.length}
			disabled={picking.full && on === 0}
			// With no room for the rest, a press on a half-picked list lets go of it.
			onCheckedChange={(checked) => picking.set(issues, checked && !picking.full)}
		>
			<Checkbox.Indicator />
		</Checkbox.Root>
	);
}

/** The bar that starts triage on what is picked, or leaves it be. */
export function PickBar({ held, picking }: { readonly held: HeldBoard; readonly picking: Picking }) {
	const triage = held.can.triage;
	const action = useAction(held);
	const { t } = useMessages(messages);
	if (triage === undefined) return null;
	const issues = [...picking.picked];
	const start = async () => {
		const answer = await action.run((ctx) => triage.startTriage({ issues }, ctx));
		if (answer.kind === "done") picking.end();
	};
	return (
		<div className={styles.pickBar} data-pick-bar={issues.length}>
			<p className={styles.quiet}>{picking.full ? t("pickedMax", PICKED_MAX) : t("pickHint")}</p>
			<div className={styles.controls}>
				<Button hierarchy="secondary" onClick={picking.end}>
					{t("cancel")}
				</Button>
				<Button pending={action.pending} disabled={issues.length === 0} onClick={start}>
					{t("startTriage", issues.length)}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** Under an issue's title: that triage is at work on it. */
export function TriageProgress({ stage }: { readonly stage: Triaged["stage"] | undefined }) {
	const { t } = useMessages(messages);
	if (stage !== "queued" && stage !== "judging" && stage !== "checking") return null;
	return <p className={styles.quiet}>{t(`triage_${stage}`)}</p>;
}

const UNDER_WAY = ["queued", "judging", "checking", "applying"] as const;

/** Starts triage on `issue` alone. It judges, and changes nothing on GitHub, so one press is enough. */
export function TriageOne({ held, issue }: { readonly held: HeldBoard; readonly issue: number }) {
	const triage = held.can.triage;
	const action = useAction(held);
	const { t } = useMessages(messages);
	if (triage === undefined) return null;
	return (
		<div className={styles.controls}>
			<Button
				hierarchy="secondary"
				pending={action.pending}
				onClick={() => action.run((ctx) => triage.startTriage({ issues: [issue] }, ctx))}
			>
				{t("startTriage", 1)}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** What triage found and nobody decided yet, above everything else, and how much is still under way. */
export function TriageResults({
	held,
	snapshot,
	about,
}: {
	readonly held: HeldBoard;
	readonly snapshot: Snapshot;
	/** The issues it is about; left out: all. */
	readonly about?: ReadonlySet<number>;
}) {
	const triaged = held.data.triaged.filter(({ issue }) => about?.has(issue) !== false);
	const { t } = useMessages(messages);
	const issues = new Map(snapshot.issues.map((issue) => [issue.number, issue]));
	const results = triaged.filter(({ stage }) => WITH_RESULT.has(stage));
	const progress = UNDER_WAY.flatMap((stage) => {
		const count = triaged.filter((one) => one.stage === stage).length;
		return count === 0 ? [] : [t(`progress_${stage}`, count)];
	});
	if (results.length === 0 && progress.length === 0) return null;
	return (
		<section data-triage-results={results.length}>
			<div className={styles.listHead}>
				<Heading level={2} size={6}>
					{t("results")} {results.length > 0 && <span className={styles.count}>{results.length}</span>}
				</Heading>
				{results.length > 0 && (
					<CopyButton value={() => resultsText(snapshot, triaged)} copiedLabel={t("copied")}>
						{t("copyResults")}
					</CopyButton>
				)}
			</div>
			{progress.length > 0 && <p className={styles.quiet}>{progress.join(", ")}</p>}
			{results.length > 0 && (
				<ul className={styles.rows} data-urgent>
					{results.map((one) => {
						const issue = issues.get(one.issue);
						// Closed on GitHub: the look that saw it is about to drop its verdict.
						if (issue === undefined) return null;
						return (
							<li
								key={one.issue}
								className={styles.result}
								data-triage-result={one.issue}
								data-stage={one.stage}
							>
								<GitHubLink href={issue.url}>
									<span className={styles.number}>#{one.issue}</span> {issue.title}
								</GitHubLink>
								<Result held={held} one={one} defaultBranch={snapshot.defaultBranch} />
							</li>
						);
					})}
				</ul>
			)}
		</section>
	);
}

type ResultProps = { readonly held: HeldBoard; readonly one: Triaged; readonly defaultBranch: string };

/** One issue's verdict, or both when the looks differ, with the ways to decide. */
function Result({ held, one, defaultBranch }: ResultProps) {
	const { issue, stage, first, second, trouble, session, problem, own } = one;
	const triage = held.can.triage;
	const action = useAction(held);
	const [form, setForm] = useState<"never" | "open" | "closed">("never");
	const changing = form === "open";
	const { t } = useMessages(messages);
	const busy = action.pending || stage === "applying";
	const apply = (look: Look, { verdict, comment }: { readonly verdict: Verdict; readonly comment: string }) =>
		void action.run((ctx) => triage?.applyVerdict({ issue, look, verdict, comment }, ctx));
	// A person's own verdict stands in for the agents', which stay as the record of what was judged. While one is filled in,
	// its press is the only one there.
	const mayApply = triage !== undefined && own === null && !changing;
	const shared = { busy, defaultBranch, onApply: mayApply ? apply : undefined };
	const differ = first !== null && second !== null && !agree(first, second);
	return (
		<>
			{own !== null && (
				<OwnFinding
					own={own}
					busy={busy}
					refused={problem !== "none"}
					defaultBranch={defaultBranch}
					onApply={
						triage === undefined || changing
							? undefined
							: (comment) => void action.run((ctx) => triage.applyOwnVerdict({ issue, ...own, comment }, ctx))
					}
				/>
			)}
			{own !== null && problem !== "none" && <Problem problem={problem} />}
			{differ && <p>{t("differ")}</p>}
			{first !== null && <Finding {...shared} look="first" found={first} titled={differ || own !== null} />}
			{differ && <Finding {...shared} look="second" found={second} titled />}
			{!differ && second !== null && (
				<p className={styles.quiet}>
					{t("agreed")} {second.evidence}
				</p>
			)}
			{trouble !== "none" && <p>{t(first === null ? `none_${trouble}` : `unchecked_${trouble}`)}</p>}
			{own === null && problem !== "none" && <Problem problem={problem} />}
			{triage !== undefined && changing && (
				<OwnVerdictForm
					held={held}
					issue={issue}
					shown={own ?? first ?? undefined}
					defaultBranch={defaultBranch}
					busy={busy}
					onClose={() => setForm("closed")}
				/>
			)}
			{triage !== undefined && (
				<div className={styles.controls}>
					{!changing && (
						<Button
							hierarchy="secondary"
							disabled={busy}
							// Back from the form: where the focus came from.
							autoFocus={form === "closed"}
							onClick={() => setForm("open")}
						>
							{t(first === null && own === null ? "setVerdict" : "changeVerdict")}
						</Button>
					)}
					<Button
						hierarchy="secondary"
						disabled={busy}
						onClick={() => action.run((ctx) => triage.dismissVerdict({ issue }, ctx))}
					>
						{t("dismiss")}
					</Button>
					<OpenSession held={held} session={first?.session ?? session} label={t("openSession")} />
					<OpenSession held={held} session={second?.session ?? NO_SESSION} label={t("openSecond")} />
					{first !== null && second === null && (
						<OpenSession held={held} session={session} label={t("openSecond")} />
					)}
				</div>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}

function Problem({ problem }: { readonly problem: Exclude<Triaged["problem"], "none"> }) {
	const { t } = useMessages(messages);
	return <p className={styles.problem}>{t(`applyProblem_${problem}`)}</p>;
}

/** A person's own verdict, on its way to GitHub or refused there, with the way to send it again as it is. */
function OwnFinding({
	own,
	busy,
	refused,
	defaultBranch,
	onApply,
}: {
	readonly own: Own;
	readonly busy: boolean;
	readonly refused: boolean;
	readonly defaultBranch: string;
	readonly onApply: ((comment: string) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const applyWords = useApplyWords();
	const comment = commentOf(own, defaultBranch);
	return (
		<div className={styles.finding} data-look="own" data-verdict={own.verdict}>
			<div className={styles.controls}>
				<strong>{t("look_own")}</strong>
				<Chip.Root variant="soft" semantic="neutral">
					<Chip.Label>{t(`verdict_${own.verdict}`)}</Chip.Label>
				</Chip.Root>
				{own.duplicateOf !== undefined && <span className={styles.quiet}>{t("duplicateOf", own.duplicateOf)}</span>}
			</div>
			{comment !== "" ? (
				<Comment text={comment} />
			) : (
				own.evidence !== "" && <p className={styles.evidence}>{own.evidence}</p>
			)}
			{onApply !== undefined && (
				<div>
					<Button pending={busy} onClick={() => onApply(comment)}>
						{refused ? t("tryAgain") : applyWords(own.verdict)}
					</Button>
				</div>
			)}
		</div>
	);
}

/** No session: nothing to open. */
const NO_SESSION = "" as SessionId;

/** One look's verdict: what it is, why, and the button that does what it says. */
function Finding({
	look,
	found,
	titled,
	busy,
	defaultBranch,
	onApply,
}: {
	readonly look: Look;
	readonly found: Judged;
	readonly titled: boolean;
	readonly busy: boolean;
	readonly defaultBranch: string;
	readonly onApply: ((look: Look, seen: { readonly verdict: Verdict; readonly comment: string }) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const applyWords = useApplyWords();
	const { verdict, evidence, confidence, question, duplicateOf } = found;
	const effect = effectOf(verdict);
	const comment = commentOf(found, defaultBranch);
	return (
		<div className={styles.finding} data-look={look} data-verdict={verdict}>
			<div className={styles.controls}>
				{titled && <strong>{t(`look_${look}`)}</strong>}
				<Chip.Root variant="soft" semantic="neutral">
					<Chip.Label>{t(`verdict_${verdict}`)}</Chip.Label>
				</Chip.Root>
				<span className={styles.quiet}>{t(`confidence_${confidence}`)}</span>
				{verdict === "duplicate" && duplicateOf !== undefined && (
					<span className={styles.quiet}>{t("duplicateOf", duplicateOf)}</span>
				)}
			</div>
			{effect.kind === "close" ? (
				// The evidence is in the comment: said once, as it will read on GitHub.
				<Comment text={comment} />
			) : (
				<p className={styles.evidence}>{evidence}</p>
			)}
			{question !== undefined && question !== "" && (
				<p className={styles.evidence}>
					<strong>{t("question")}</strong> {question}
				</p>
			)}
			{onApply !== undefined && effect.kind !== "none" && (
				<div>
					<Button pending={busy} onClick={() => onApply(look, { verdict, comment })}>
						{applyWords(verdict)}
					</Button>
				</div>
			)}
		</div>
	);
}
