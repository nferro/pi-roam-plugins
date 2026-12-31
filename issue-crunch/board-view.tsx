// The board's view: what triage found, then what needs someone, what is under way and what could start, the rest folded; or
// the same rows by epic; or one issue alone (`alone-view.tsx`). Every row links to GitHub. The rows are `board-rows.tsx`'s, triage's
// own parts `triage-view.tsx`'s, the coordinator's `coordinator-view.tsx`'s, what is left on the machines `remains-view.tsx`'s.
import {
	Button,
	Collapsible,
	Field,
	Form,
	Heading,
	Input,
	SegmentedControl,
	Stack,
	Text,
} from "@earendil-works/elanor-react";
import {
	ChevronRightIcon,
	ErrorLine,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { AloneScreen } from "./alone-view.tsx";
import styles from "./board.module.css";
import { CheckedAt, ProblemLine, RefreshButton, SetUpLine } from "./board-lines.tsx";
import type { BoardMode, WholeMode } from "./board-route.ts";
import { EpicSection, ListHeading, Rows } from "./board-rows.tsx";
import { CodingContext, QueueNotes } from "./coding-view.tsx";
import type { BoardKind, Run, Snapshot, Triaged } from "./contract.ts";
import { CoordinatorButton } from "./coordinator-view.tsx";
import { GitHubLink } from "./github-link.tsx";
import { messages } from "./messages.ts";
import { RemainsList } from "./remains-view.tsx";
import { groupsOf, keptOf, type PullsKnown, type SectionName, sectionsOf } from "./sections.ts";
import { ListPick, PickBar, PickContext, TriageResults, usePicking } from "./triage-view.tsx";

/** What the view reads, there in `held.data` from the first render. */
export const BOARD_READ = [
	"repo",
	"snapshot",
	"freshness",
	"triaged",
	"frozen",
	"workplace",
	"runs",
	"queue",
	"heads",
	"reviews",
	"rounds",
	"merges",
	"merged",
	"remains",
] as const;

export type BoardProps = ThingViewProps<typeof BoardKind, typeof BOARD_READ, BoardMode>;

/** The lists shown open, and the ones folded under "Everything else". */
const OPEN = ["working", "next", "ready"] as const satisfies readonly SectionName[];
const FOLDED = [
	"built",
	"blocked",
	"landed",
	"held",
	"person",
	"info",
	"untriaged",
] as const satisfies readonly SectionName[];

export function BoardScreen({ held, route, workspace, thing }: BoardProps) {
	const { repo, snapshot, freshness, triaged, frozen, workplace, runs, queue } = held.data;
	const { heads, reviews, rounds, merges, merged, remains } = held.data;
	const { t } = useMessages(messages);
	const naming = repo === "" || (snapshot === null && freshness.problem === "missing");
	const picking = usePicking(snapshot, triaged, runs);
	const triage = held.can.triage;
	const coding = useMemo(
		() => (snapshot === null ? undefined : { held, snapshot, canQueue: workplace !== null }),
		[held, snapshot, workplace],
	);
	const known = useMemo(() => ({ heads, reviews, rounds, merges }), [heads, reviews, rounds, merges]);
	if (typeof route.value === "number" && !naming) {
		return (
			<AloneScreen
				// Another one begins at the top, with nothing typed for this one.
				key={route.value}
				held={held}
				workspace={workspace}
				thing={thing}
				number={route.value}
				merged={merged}
				canTriage={picking.can}
				onWhole={() => route.go("todo")}
			/>
		);
	}
	return (
		<div className={styles.board} data-issue-board={route.value}>
			<div className={styles.column}>
				{repo !== "" && <Head held={held} route={route} onTriage={picking.active ? undefined : picking.begin} />}
				<ProblemLine freshness={freshness} />
				{naming ? (
					<RepoForm held={held} />
				) : snapshot === null ? (
					freshness.problem === "none" && <Text>{t("firstLook")}</Text>
				) : (
					<>
						<FreezeLine held={held} branch={snapshot.defaultBranch} />
						{workplace === null && held.can.code !== undefined && (
							<SetUpLine workspace={workspace} thing={thing} />
						)}
						<QueueNotes held={held} queue={queue} />
						<TriageResults held={held} snapshot={snapshot} />
						<CodingContext value={coding}>
							<PickContext value={triage === undefined || !picking.active ? undefined : picking}>
								{route.value === "epics" ? (
									<ByEpic snapshot={snapshot} triaged={triaged} frozen={frozen} runs={runs} known={known} />
								) : (
									<ByTodo snapshot={snapshot} triaged={triaged} frozen={frozen} runs={runs} known={known} />
								)}
							</PickContext>
						</CodingContext>
					</>
				)}
				{/* Also of a repository the board followed before, whatever GitHub says of this one. */}
				<RemainsList held={held} remains={remains} snapshot={snapshot} />
			</div>
			{triage !== undefined && picking.active && <PickBar held={held} picking={picking} />}
		</div>
	);
}

/** The repository, how fresh the board is, a look now, how its rows are grouped, and the ways into triage and to the coordinator. */
function Head({
	held,
	route,
	onTriage,
}: Pick<BoardProps, "held" | "route"> & { readonly onTriage: (() => void) | undefined }) {
	const { repo, snapshot, freshness } = held.data;
	const triage = held.can.triage;
	const asking = useAction(held);
	const { t } = useMessages(messages);
	return (
		<header className={styles.head}>
			<div className={styles.title}>
				<Heading level={1} size={4}>
					<GitHubLink href={`https://github.com/${repo}`}>{repo}</GitHubLink>
				</Heading>
				<CheckedAt freshness={freshness} />
			</div>
			<div className={styles.controls}>
				<SegmentedControl.Root<WholeMode>
					aria-label={t("groupBy")}
					value={[route.value === "epics" ? "epics" : "todo"]}
					// Pressing the pressed one clears the choice: the board is always grouped one way, so it stays.
					onValueChange={([mode]) => mode !== undefined && route.replace(mode)}
				>
					<SegmentedControl.Item value="todo">{t("byTodo")}</SegmentedControl.Item>
					<SegmentedControl.Item value="epics">{t("byEpic")}</SegmentedControl.Item>
				</SegmentedControl.Root>
				<RefreshButton held={held} />
				{triage !== undefined && onTriage !== undefined && snapshot !== null && (
					<Button
						hierarchy="secondary"
						pending={asking.pending}
						// Asked first, so nobody picks issues for a triage that can't start.
						onClick={async () => {
							const answer = await asking.run((ctx) => triage.checkTriage({}, ctx));
							if (answer.kind === "done") onTriage();
						}}
					>
						{t("triage")}
					</Button>
				)}
				<CoordinatorButton held={held} />
			</div>
			<ErrorLine text={asking.error} />
		</header>
	);
}

/** Whether pull requests may be merged into the default branch now, and the way to change that, for those who may. */
function FreezeLine({ held, branch }: Pick<BoardProps, "held"> & { readonly branch: string }) {
	const freeze = held.can.freeze;
	const { frozen } = held.data;
	const action = useAction(held);
	const { t } = useMessages(messages);
	return (
		<div className={frozen ? styles.frozen : styles.open} data-board-frozen={frozen}>
			<p className={styles.fill}>{t(frozen ? "frozenLine" : "openLine", branch)}</p>
			{freeze !== undefined && (
				<Button
					hierarchy="secondary"
					pending={action.pending}
					onClick={() => action.run((ctx) => freeze.setFrozen({ frozen: !frozen }, ctx))}
				>
					{t(frozen ? "unfreeze" : "freeze")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

/** Names the board's repository, for those who may. */
function RepoForm({ held }: Pick<BoardProps, "held">) {
	const [draft, setDraft] = useState(held.data.repo);
	const edit = held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);
	if (edit === undefined) return <Text>{t("repoNone")}</Text>;
	const repo = draft.trim().replace(/^https:\/\/github\.com\//, "");
	return (
		<Form onFormSubmit={() => void action.run((ctx) => edit.setRepo({ repo }, ctx))}>
			<Stack align="stretch" gap="medium">
				<Text>{t("repoAsk")}</Text>
				<Field.Root name="repo">
					<Field.Label>{t("repoLabel")}</Field.Label>
					<Input
						autoComplete="off"
						autoCapitalize="none"
						spellCheck={false}
						value={draft}
						onChange={(event) => setDraft(event.currentTarget.value)}
					/>
					<Field.Description>{t("repoHint")}</Field.Description>
				</Field.Root>
				<ErrorLine text={action.error} />
				<div>
					<Button type="submit" pending={action.pending} disabled={!/^[\w-]+\/[\w.-]+$/.test(repo)}>
						{t("repoSave")}
					</Button>
				</div>
			</Stack>
		</Form>
	);
}

/** What both ways of drawing the rows take: GitHub's side, triage's, the coding agents' and the pull requests' reviews. */
type RowsOf = {
	readonly snapshot: Snapshot;
	readonly triaged?: readonly Triaged[];
	readonly frozen?: boolean;
	readonly runs?: readonly Run[];
	readonly known?: PullsKnown;
};

const NONE: readonly never[] = [];

/** The rows by what to do, the lists nobody has to act on folded. */
export function ByTodo({ snapshot, triaged = NONE, frozen = false, runs = NONE, known }: RowsOf) {
	const sections = useMemo(
		() => sectionsOf(snapshot, keptOf(triaged), frozen, runs, known),
		[snapshot, triaged, frozen, runs, known],
	);
	const { t } = useMessages(messages);
	const folded = FOLDED.filter((name) => sections[name].length > 0);
	return (
		<>
			<section>
				<ListHeading title={t("list_needsYou")} count={sections.needsYou.length} />
				{sections.needsYou.length === 0 ? (
					<p className={styles.quiet}>{t("nothingNeedsYou")}</p>
				) : (
					<Rows rows={sections.needsYou} triaged={triaged} urgent />
				)}
			</section>
			{OPEN.filter((name) => sections[name].length > 0).map((name) => (
				<section key={name} data-board-list={name}>
					<ListHeading title={t(`list_${name}`)} count={sections[name].length} rows={sections[name]} />
					<Rows rows={sections[name]} triaged={triaged} />
				</section>
			))}
			{folded.length > 0 && (
				<section>
					<ListHeading title={t("everythingElse")} />
					<div className={styles.folds}>
						{folded.map((name) => (
							<Collapsible.Root key={name} className={styles.fold} data-board-list={name}>
								<div className={styles.foldHead}>
									<ListPick list={t(`list_${name}`)} rows={sections[name]} />
									<Collapsible.Trigger className={styles.trigger}>
										<ChevronRightIcon className={styles.arrow} aria-hidden />
										<span className={styles.fill}>{t(`list_${name}`)}</span>
										<span className={styles.count}>{sections[name].length}</span>
									</Collapsible.Trigger>
								</div>
								<Collapsible.Panel>
									<Rows rows={sections[name]} triaged={triaged} />
								</Collapsible.Panel>
							</Collapsible.Root>
						))}
					</div>
				</section>
			)}
		</>
	);
}

/** The rows by epic. */
export function ByEpic({ snapshot, triaged = NONE, frozen = false, runs = NONE, known }: RowsOf) {
	const groups = useMemo(
		() => groupsOf(snapshot, keptOf(triaged), frozen, runs, known),
		[snapshot, triaged, frozen, runs, known],
	);
	return groups.map((group) => <EpicSection key={group.epic?.number ?? "none"} group={group} triaged={triaged} />);
}
