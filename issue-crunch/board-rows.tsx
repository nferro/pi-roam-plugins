// The rows of the board: an issue's or a pull request's with all that can be done with it, a list of them, and an epic's. The same
// wherever one shows, in a list or alone. Triage's own parts are `triage-view.tsx`'s, the coding agents' `coding-view.tsx`'s, the
// pull requests' `review-view.tsx`'s and `merge-view.tsx`'s.
import { Chip, Heading } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./board.module.css";
import { QueueButton, RunPart } from "./coding-view.tsx";
import { BUSY, type Epic, type Triaged } from "./contract.ts";
import { GitHubLink } from "./github-link.tsx";
import { messages } from "./messages.ts";
import { PullPart } from "./review-view.tsx";
import { type EpicGroup, isBuild, type Row } from "./sections.ts";
import { ListPick, RowPick, TriageProgress } from "./triage-view.tsx";

/** An epic with its progress and its open rows; or the rows of none. */
export function EpicSection({
	group: { epic, rows },
	triaged,
}: {
	readonly group: EpicGroup;
	readonly triaged: readonly Triaged[];
}) {
	const { t } = useMessages(messages);
	return (
		<section data-board-epic={epic?.number ?? "none"}>
			{epic === undefined ? (
				<ListHeading title={t("noEpic")} count={rows.length} rows={rows} />
			) : (
				<>
					<div className={styles.listHead}>
						<ListPick list={epic.title} rows={rows} />
						<Heading level={2} size={6}>
							<GitHubLink href={epic.url}>
								<span className={styles.number}>#{epic.number}</span> {epic.title}
							</GitHubLink>
						</Heading>
					</div>
					<EpicProgress epic={epic} />
				</>
			)}
			{rows.length === 0 ? <p className={styles.quiet}>{t("epicEmpty")}</p> : <Rows rows={rows} triaged={triaged} />}
		</section>
	);
}

function EpicProgress({ epic: { closed, total } }: { readonly epic: Epic }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.progress}>
			<progress className={styles.bar} value={closed} max={Math.max(total, 1)} aria-hidden />
			<span className={styles.quiet}>{t("epicProgress", closed, total)}</span>
		</div>
	);
}

/** A list's title and count; `rows`, where the whole list can be picked. */
export function ListHeading({
	title,
	count,
	rows,
}: {
	readonly title: string;
	readonly count?: number;
	readonly rows?: readonly Row[];
}) {
	return (
		<div className={styles.listHead}>
			{rows !== undefined && <ListPick list={title} rows={rows} />}
			<Heading level={2} size={6}>
				{title} {count !== undefined && <span className={styles.count}>{count}</span>}
			</Heading>
		</div>
	);
}

export function Rows({
	rows,
	triaged,
	urgent = false,
}: {
	readonly rows: readonly Row[];
	readonly triaged: readonly Triaged[];
	readonly urgent?: boolean;
}) {
	const stages = new Map(triaged.map(({ issue, stage }) => [issue, stage]));
	return (
		<ul className={styles.rows} data-urgent={urgent || undefined}>
			{rows.map((row) =>
				row.kind === "pull" ? (
					<BoardRow key={`p${row.pull.number}`} row={row} />
				) : (
					<BoardRow key={`i${row.issue.number}`} row={row} triage={stages.get(row.issue.number)} />
				),
			)}
		</ul>
	);
}

/** The tint of each stage's chip; the others are neutral. */
const TINT: Partial<Record<Row["stage"], "positive" | "warning" | "negative">> = {
	mergeable: "positive",
	reviewed: "positive",
	built: "positive",
	finished: "positive",
	conflict: "warning",
	waiting: "warning",
	stalled: "warning",
	findings: "warning",
	reviewFailed: "warning",
	barred: "warning",
	unclear: "warning",
	failed: "negative",
	runFailed: "negative",
};

function BoardRow({ row, triage }: { readonly row: Row; readonly triage?: Triaged["stage"] | undefined }) {
	const { t } = useMessages(messages);
	const { number, title, url } = row.kind === "pull" ? row.pull : row.issue;
	return (
		<li
			className={styles.row}
			data-board-row={number}
			data-stage={row.stage}
			data-build={row.kind === "pull" || isBuild(row.stage) || undefined}
		>
			<RowPick row={row} />
			<div className={styles.body}>
				<GitHubLink href={url}>
					<span className={styles.number}>#{number}</span> {title}
				</GitHubLink>
				<Detail row={row} />
				<TriageProgress stage={triage} />
				<RunPart row={row} />
				{row.kind === "pull" && <PullPart row={row} />}
			</div>
			<div className={styles.stage}>
				{(triage === undefined || !BUSY.has(triage)) && <QueueButton row={row} />}
				<Chip.Root variant="soft" semantic={TINT[row.stage] ?? "neutral"}>
					<Chip.Label>
						{row.kind === "issue" && row.stage === "person" && row.kept?.as !== undefined
							? t(`kept_${row.kept.as}`)
							: t(`stage_${row.stage}`)}
					</Chip.Label>
				</Chip.Root>
			</div>
		</li>
	);
}

/** The line under a row's title: what a pull request goes into and closes, what an issue waits for. */
function Detail({ row }: { readonly row: Row }) {
	const { t } = useMessages(messages);
	if (row.kind === "pull") {
		const { base, checks, issues } = row.pull;
		const words = [
			t("pullInto", base),
			row.stage === "frozen" && t("branchFrozen", base),
			checks === "none" && t("noChecks"),
		]
			.filter((one) => one !== false)
			.join(", ");
		return (
			<p className={styles.quiet}>
				{words}
				{issues.length > 0 && `, ${t("closes")} ${issues.map((issue) => `#${issue}`).join(", ")}`}
			</p>
		);
	}
	if (row.landed !== undefined) {
		return (
			<p className={styles.quiet}>
				{t(row.stage === "built" ? "builtIn" : "landedIn", row.landed.branch)}{" "}
				<GitHubLink href={row.landed.url}>#{row.landed.pull}</GitHubLink>
			</p>
		);
	}
	if (row.issue.blockedBy > 0) return <p className={styles.quiet}>{t("blockedBy", row.issue.blockedBy)}</p>;
	if (row.kept !== undefined && row.kept.note !== "") return <p className={styles.quiet}>{row.kept.note}</p>;
	if (row.epic !== undefined) return <p className={styles.quiet}>{t("subIssuesDone", row.epic.total)}</p>;
	return null;
}
