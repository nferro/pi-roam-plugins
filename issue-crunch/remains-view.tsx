// What agents left on their machines, on the board's page: a folded list with why each is still there, and the way to throw one
// away. That looks at the machine first and shows all that would be lost; the press sends along just that, so nothing else can be
// removed. File names and commits come from a repository, and git's words from a machine: they are shown as plain text.
import { Button, Collapsible, Heading } from "@earendil-works/elanor-react";
import { ChevronRightIcon, ErrorLine, type Held, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./board.module.css";
import { CommandOutput } from "./command-output.tsx";
import type { BoardKind, Loss, Remains, Snapshot } from "./contract.ts";
import { GitHubLink } from "./github-link.tsx";
import { type Why, WITH_OUTPUT } from "./keep-rules.ts";
import { messages } from "./messages.ts";
import { useNow } from "./now.ts";

/** The board as its view holds it, with what is left. */
type HeldBoard = Held<(typeof BoardKind)["contract"], readonly ["repo", "remains"]>;

/** Everything left on the machines, folded: nothing in it is urgent. */
export function RemainsList({
	held,
	remains,
	snapshot,
}: {
	readonly held: HeldBoard;
	readonly remains: readonly Remains[];
	/** `null`: GitHub was not read yet, so no title is known. */
	readonly snapshot: Snapshot | null;
}) {
	const { t } = useMessages(messages);
	if (remains.length === 0) return null;
	return (
		<section>
			<Collapsible.Root className={styles.fold} data-board-list="remains">
				<div className={styles.foldHead}>
					<Collapsible.Trigger className={styles.trigger}>
						<ChevronRightIcon className={styles.arrow} aria-hidden />
						<span className={styles.fill}>{t("list_remains")}</span>
						<span className={styles.count}>{remains.length}</span>
					</Collapsible.Trigger>
				</div>
				<Collapsible.Panel>
					<p className={styles.hint}>{t("remainsHint")}</p>
					<ul className={styles.rows}>
						{remains.map((one) => (
							<RemainsRow key={`${one.issue} ${one.orphan}`} held={held} one={one} snapshot={snapshot} />
						))}
					</ul>
				</Collapsible.Panel>
			</Collapsible.Root>
		</section>
	);
}

/** What is left of one issue, in the open. */
export function RemainsOpen({
	held,
	remains,
	snapshot,
}: {
	readonly held: HeldBoard;
	readonly remains: readonly Remains[];
	readonly snapshot: Snapshot;
}) {
	const { t } = useMessages(messages);
	if (remains.length === 0) return null;
	return (
		<section data-board-list="remains">
			<div className={styles.listHead}>
				<Heading level={2} size={6}>
					{t("list_remains")}
				</Heading>
			</div>
			<ul className={styles.rows}>
				{remains.map((one) => (
					<RemainsRow key={`${one.issue} ${one.orphan}`} held={held} one={one} snapshot={snapshot} />
				))}
			</ul>
		</section>
	);
}

const HOUR_MS = 60 * 60_000;

function RemainsRow({
	held,
	one,
	snapshot,
}: {
	readonly held: HeldBoard;
	readonly one: Remains;
	readonly snapshot: Snapshot | null;
}) {
	const { issue, orphan, repo, worktree, branch, stage, why, checkedAt, mayCheck, mayThrow } = one;
	const code = held.can.code;
	const action = useAction(held);
	const now = useNow();
	const { t } = useMessages(messages);
	const isOurs = repo === held.data.repo;
	const title = isOurs ? snapshot?.issues.find(({ number }) => number === issue)?.title : undefined;
	return (
		<li className={styles.row} data-remains={issue} data-stage={stage} data-build>
			<div className={styles.body}>
				<GitHubLink href={`https://github.com/${repo}/issues/${issue}`}>
					{isOurs ? <span className={styles.number}>#{issue}</span> : t("remainsOf", issue, repo)} {title}
				</GitHubLink>
				{stage !== "told" && <p className={styles.quiet}>{t("remainsAt", worktree)}</p>}
				{stage !== "idle" && <p className={styles.said}>{t(`remains_${stage}`)}</p>}
				{stage === "idle" && why.length === 0 && <p className={styles.said}>{t("remains_due")}</p>}
				<WhyList why={why} />
				{checkedAt > 0 && (
					<p className={styles.quiet}>{t("remainsChecked", Math.floor((now - checkedAt) / HOUR_MS))}</p>
				)}
				{code !== undefined && mayCheck && (
					<div className={styles.controls}>
						<Button
							hierarchy="secondary"
							aria-label={t("checkAgainLabel", issue)}
							pending={action.pending}
							disabled={stage === "asked"}
							onClick={() => action.run((ctx) => code.checkRemains({ issue, orphan }, ctx))}
						>
							{t("checkAgain")}
						</Button>
						{why.some(({ kind }) => kind === "noMachine") ? (
							<ForgetButton held={held} left={{ issue, orphan, worktree, branch }} />
						) : (
							mayThrow && <ThrowAway held={held} issue={issue} orphan={orphan} />
						)}
					</div>
				)}
				{code !== undefined && stage === "told" && (
					<div className={styles.controls}>
						<Button
							hierarchy="secondary"
							pending={action.pending}
							onClick={() => action.run((ctx) => code.dismissRemains({ issue, orphan }, ctx))}
						>
							{t("dismiss")}
						</Button>
					</div>
				)}
				<ErrorLine text={action.error} />
			</div>
		</li>
	);
}

/** Each reason in a line, with the first names it is about. */
function WhyList({ why }: { readonly why: readonly Why[] }) {
	const { t } = useMessages(messages);
	if (why.length === 0) return null;
	return (
		<ul className={styles.why}>
			{why.map(({ kind, count, names, detail }) => (
				<li key={kind} data-why={kind}>
					{t(`why_${kind}`, count, detail)}
					{names.length > 0 && (
						<ul className={styles.names}>
							{names.map((name, at) => (
								// Two may look the same once what is hidden in them is made visible.
								// biome-ignore lint/suspicious/noArrayIndexKey: the list never changes in place
								<li key={at}>{name}</li>
							))}
						</ul>
					)}
					{count > names.length && names.length > 0 && (
						<p className={styles.quiet}>{t("remainsMore", count - names.length)}</p>
					)}
					{WITH_OUTPUT.has(kind) && <CommandOutput text={detail} />}
				</li>
			))}
		</ul>
	);
}

/** What the board's own run of `issue` left (`undefined`: nothing that shows). */
function leftBy(held: HeldBoard, issue: number): Remains | undefined {
	return held.data.remains.find((one) => one.issue === issue && one.orphan === "");
}

/** On a run's own row, among what else can be done with it: the way to throw away what it left, for those who may. */
export function ThrowAwayRun({ held, issue }: { readonly held: HeldBoard; readonly issue: number }) {
	return leftBy(held, issue)?.mayThrow === true ? <ThrowAway held={held} issue={issue} orphan="" /> : null;
}

/** On a run's own row: how far throwing away what it left is, or why that came to nothing. */
export function RemainsNote({ held, issue }: { readonly held: HeldBoard; readonly issue: number }) {
	const { t } = useMessages(messages);
	const one = leftBy(held, issue);
	if (one === undefined) return null;
	// That it is not merged is what the row is about.
	const news = one.why.filter(({ kind }) => kind !== "unmerged" && kind !== "closed" && kind !== "openPull");
	return (
		<>
			{one.stage !== "idle" && <p className={styles.said}>{t(`remains_${one.stage}`)}</p>}
			<WhyList why={news} />
		</>
	);
}

/** The button that looks at what would be lost, then the question with that. */
function ThrowAway({
	held,
	issue,
	orphan,
}: {
	readonly held: HeldBoard;
	readonly issue: number;
	readonly orphan: string;
}) {
	const code = held.can.code;
	const action = useAction(held);
	const [loss, setLoss] = useState<Loss>();
	/** What was shown before was too old for a press. */
	const [wasOld, setWasOld] = useState(false);
	const { t } = useMessages(messages);
	if (code === undefined) return null;
	const look = async () => {
		const answer = await action.run((ctx) => code.lookAtRemains({ issue, orphan }, ctx));
		if (answer.kind === "done") setLoss(answer.value);
	};
	if (loss === undefined) {
		return (
			<>
				<Button
					hierarchy="secondary"
					aria-label={t("throwAwayLabel", issue)}
					pending={action.pending}
					onClick={look}
				>
					{t("throwAway")}
				</Button>
				{action.pending && <p className={styles.quiet}>{t("throwLooking")}</p>}
				<ErrorLine text={action.error} />
			</>
		);
	}
	const { worktree, branch, commit, print, at, lost, bars } = loss;
	const close = () => {
		setLoss(undefined);
		setWasOld(false);
	};
	const press = async () => {
		const answer = await action.run((ctx) => code.throwAway({ issue, orphan, commit, print, at }, ctx));
		if (answer.kind !== "done") return;
		if (answer.value === "taken") return close();
		setWasOld(true);
		await look();
	};
	if (bars.some(({ kind }) => kind === "noMachine")) {
		return <Forget held={held} left={{ issue, orphan, worktree, branch }} onClose={close} />;
	}
	return (
		<fieldset className={styles.question} data-throw-question={issue}>
			<legend>{t("throwAsk", issue)}</legend>
			{wasOld && <p className={styles.problem}>{t("throwOld")}</p>}
			{bars.length > 0 ? (
				<>
					<p>{t("throwBarred")}</p>
					<WhyList why={bars} />
				</>
			) : (
				<>
					<p>{t("throwWhat", worktree, branch)}</p>
					<p>{t(lost.length === 0 ? "throwNothing" : "throwLost")}</p>
					<WhyList why={lost} />
				</>
			)}
			<ErrorLine text={action.error} />
			<div className={styles.controls}>
				{bars.length === 0 && (
					<Button semantic="negative" pending={action.pending} onClick={press}>
						{t(lost.length === 0 ? "throwNow" : "throwAnyway")}
					</Button>
				)}
				{/* The press that opened the question took its button away: the focus goes on here, not on what deletes. */}
				<Button hierarchy="secondary" autoFocus disabled={action.pending} onClick={close}>
					{t("cancel")}
				</Button>
			</div>
		</fieldset>
	);
}

/** What a run left where nobody can look any more. */
type LeftThere = Pick<Remains, "issue" | "orphan" | "worktree" | "branch">;

/** The button to forget a run whose machine is gone, then the question. */
function ForgetButton({ held, left }: { readonly held: HeldBoard; readonly left: LeftThere }) {
	const [asked, setAsked] = useState(false);
	const { t } = useMessages(messages);
	if (asked) return <Forget held={held} left={left} onClose={() => setAsked(false)} />;
	return (
		<Button hierarchy="secondary" aria-label={t("forgetLabel", left.issue)} onClick={() => setAsked(true)}>
			{t("forget")}
		</Button>
	);
}

/** The question before a run is forgotten: what it left stays where it is, and nobody is told of it again. */
function Forget({
	held,
	left: { issue, orphan, worktree, branch },
	onClose,
}: {
	readonly held: HeldBoard;
	readonly left: LeftThere;
	readonly onClose: () => void;
}) {
	const code = held.can.code;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const press = async () => {
		const answer = await action.run((ctx) => code?.forgetRun({ issue, orphan }, ctx));
		if (answer.kind === "done") onClose();
	};
	return (
		<fieldset className={styles.question} data-forget-question={issue}>
			<legend>{t("forgetAsk", issue)}</legend>
			<p>{t("forgetWhat", worktree, branch)}</p>
			<ErrorLine text={action.error} />
			<div className={styles.controls}>
				<Button semantic="negative" pending={action.pending} onClick={press}>
					{t("forgetNow")}
				</Button>
				<Button hierarchy="secondary" autoFocus disabled={action.pending} onClick={onClose}>
					{t("cancel")}
				</Button>
			</div>
		</fieldset>
	);
}
