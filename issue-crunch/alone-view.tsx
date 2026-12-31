// One issue or pull request alone, where a link in an agent's answer leads: its row as the lists have it, with all that can be done
// with it, what belongs to it, and the way to the whole board. Made for a phone first, and nothing in it is folded away. What there
// is to show is `alone.ts`'s to say.
import { Button, Heading, Link, Text } from "@earendil-works/elanor-react";
import { ArrowBackIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useMemo } from "react";
import { type Alone, aloneOf, leftOf, type Own } from "./alone.ts";
import styles from "./board.module.css";
import { CheckedAt, ProblemLine, RefreshButton, SetUpLine } from "./board-lines.tsx";
import { EpicSection, Rows } from "./board-rows.tsx";
import type { BoardProps } from "./board-view.tsx";
import { CodingContext, QueueNotes } from "./coding-view.tsx";
import type { Snapshot } from "./contract.ts";
import { UnfoldedContext } from "./fold.tsx";
import { GitHubLink } from "./github-link.tsx";
import { messages } from "./messages.ts";
import { RemainsOpen } from "./remains-view.tsx";
import { keptOf } from "./sections.ts";
import { TriageOne, TriageResults } from "./triage-view.tsx";

type AloneProps = Pick<BoardProps, "held" | "workspace" | "thing"> & {
	readonly number: number;
	/** The last merges the board saw. */
	readonly merged: BoardProps["held"]["data"]["merged"];
	/** Whether triage can be started on an issue now. */
	readonly canTriage: (issue: number) => boolean;
	readonly onWhole: () => void;
};

export function AloneScreen({ number, onWhole, ...rest }: AloneProps) {
	const { held } = rest;
	const { repo, snapshot, freshness } = held.data;
	const { t } = useMessages(messages);
	return (
		<div className={styles.board} data-issue-board={number}>
			<div className={styles.column}>
				<header className={styles.head}>
					<div className={styles.title}>
						<Heading level={1} size={4}>
							<GitHubLink href={`https://github.com/${repo}`}>{repo}</GitHubLink>
						</Heading>
						<CheckedAt freshness={freshness} />
					</div>
					<div className={styles.controls}>
						<Button hierarchy="secondary" iconStart={<ArrowBackIcon />} onClick={onWhole}>
							{t("wholeBoard")}
						</Button>
						<RefreshButton held={held} />
					</div>
				</header>
				<ProblemLine freshness={freshness} />
				{snapshot === null ? (
					freshness.problem === "none" && <Text>{t("firstLook")}</Text>
				) : (
					<UnfoldedContext value={true}>
						<One {...rest} number={number} snapshot={snapshot} />
					</UnfoldedContext>
				)}
			</div>
		</div>
	);
}

function One({
	held,
	workspace,
	thing,
	number,
	merged,
	snapshot,
	canTriage,
}: Omit<AloneProps, "onWhole"> & { readonly snapshot: Snapshot }) {
	const { repo, triaged, frozen, workplace, runs, queue, heads, reviews, rounds, merges, remains } = held.data;
	const { t } = useMessages(messages);
	const coding = useMemo(() => ({ held, snapshot, canQueue: workplace !== null }), [held, snapshot, workplace]);
	const { own, pulls, issues, about } = useMemo(
		() => aloneOf(number, snapshot, keptOf(triaged), frozen, runs, { heads, reviews, rounds, merges }),
		[number, snapshot, triaged, frozen, runs, heads, reviews, rounds, merges],
	);
	const stage = own.kind === "row" ? own.row.stage : undefined;
	const isPaused = queue.paused !== 0 && (stage === "queued" || queue.paused === number);
	const hasLeft = queue.left.some(({ issue }) => about.has(issue));
	return (
		<CodingContext value={coding}>
			{own.kind === "none" ? (
				<div className={styles.result} data-board-none={number}>
					<p>{t(merged.some(({ pull }) => pull === number) ? "aloneMerged" : "aloneNone", number)}</p>
					<OnGitHub repo={repo} number={number} />
				</div>
			) : (
				<Shown own={own} triaged={triaged}>
					{pulls.length > 0 && t("aloneInPull")}
				</Shown>
			)}
			<QueueNotes held={held} queue={{ paused: isPaused ? queue.paused : 0, left: hasLeft ? queue.left : [] }} />
			{stage === "ready" && workplace === null && held.can.code !== undefined && (
				<SetUpLine workspace={workspace} thing={thing} />
			)}
			<TriageResults held={held} snapshot={snapshot} about={about} />
			{canTriage(number) && <TriageOne held={held} issue={number} />}
			<Pulls pulls={pulls} />
			{issues.length > 0 && (
				<Part title={t("itsIssues", issues.length)}>
					{issues.map((issue) =>
						issue.own.kind === "none" ? (
							<p key={issue.number} className={styles.quiet}>
								<OnGitHub repo={repo} number={issue.number} />
							</p>
						) : (
							<Shown key={issue.number} own={issue.own} triaged={triaged} />
						),
					)}
				</Part>
			)}
			<RemainsOpen held={held} remains={leftOf(remains, repo, number, about)} snapshot={snapshot} />
		</CodingContext>
	);
}

/** The way to one that isn't on the board. GitHub leads on from an issue's address to the pull request of that number. */
function OnGitHub({ repo, number }: { readonly repo: string; readonly number: number }) {
	const { t } = useMessages(messages);
	return (
		<Link href={`https://github.com/${repo}/issues/${number}`} target="_blank" rel="noreferrer">
			{t("onGitHub", number)}
		</Link>
	);
}

/** An issue or a pull request as the board has it; `children`: a line for an open issue that has no row of its own. */
function Shown({
	own,
	triaged,
	children,
}: {
	readonly own: Exclude<Own, { readonly kind: "none" }>;
	readonly triaged: BoardProps["held"]["data"]["triaged"];
	readonly children?: ReactNode;
}) {
	switch (own.kind) {
		case "row":
			return <Rows rows={[own.row]} triaged={triaged} />;
		case "epic":
			return <EpicSection group={own.group} triaged={triaged} />;
		case "issue":
			return (
				<ul className={styles.rows}>
					<li className={styles.row} data-board-issue={own.issue.number}>
						<div className={styles.body}>
							<GitHubLink href={own.issue.url}>
								<span className={styles.number}>#{own.issue.number}</span> {own.issue.title}
							</GitHubLink>
							{children !== undefined && <p className={styles.quiet}>{children}</p>}
						</div>
					</li>
				</ul>
			);
	}
}

function Pulls({ pulls }: Pick<Alone, "pulls">) {
	const { t } = useMessages(messages);
	if (pulls.length === 0) return null;
	return (
		<Part title={t("itsPulls", pulls.length)}>
			<Rows rows={pulls} triaged={[]} />
		</Part>
	);
}

function Part({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	return (
		<section>
			<div className={styles.listHead}>
				<Heading level={2} size={6}>
					{title}
				</Heading>
			</div>
			{children}
		</section>
	);
}
