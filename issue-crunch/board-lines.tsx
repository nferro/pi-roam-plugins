// What the whole board and one issue alone both say above the rows: how fresh the board is, with a look now, what is wrong with that,
// and that nobody said yet where agents work.
import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type Held, RefreshIcon, useAction, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./board.module.css";
import type { BoardId, BoardKind, Freshness } from "./contract.ts";
import { messages } from "./messages.ts";
import { useNow } from "./now.ts";

/** When GitHub was last asked, in minutes, kept true while the board is open. */
export function CheckedAt({ freshness: { asked, checked } }: { readonly freshness: Freshness }) {
	const now = useNow();
	const { t } = useMessages(messages);
	const minutes = Math.floor((now - checked) / 60_000);
	const words =
		asked > checked
			? t("checking")
			: minutes < 1
				? t("checkedNow")
				: minutes < 60
					? t("checkedAgo", minutes)
					: t("checkedLong");
	return <p className={styles.quiet}>{words}</p>;
}

/** Has the board look at GitHub now, for those who may read it. */
export function RefreshButton({
	held,
}: {
	readonly held: Held<(typeof BoardKind)["contract"], readonly ["freshness"]>;
}) {
	const { asked, checked } = held.data.freshness;
	const read = held.can.read;
	const action = useAction(held);
	const { t } = useMessages(messages);
	if (read === undefined) return null;
	return (
		<>
			<Button
				hierarchy="secondary"
				iconStart={<RefreshIcon />}
				pending={action.pending || asked > checked}
				onClick={() => action.run((ctx) => read.refresh(ctx))}
			>
				{t("refresh")}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}

/** Why the last look at GitHub failed. */
export function ProblemLine({ freshness: { problem } }: { readonly freshness: Freshness }) {
	const { t } = useMessages(messages);
	if (problem === "none") return null;
	return (
		<output className={styles.problem} data-board-problem={problem}>
			{t(`problem_${problem}`)}
		</output>
	);
}

/** The way to the Settings that say where agents work, for those who may, until someone did. */
export function SetUpLine({ workspace, thing }: { readonly workspace: WorkspaceId; readonly thing: BoardId }) {
	const links = useLinks();
	const { t } = useMessages(messages);
	return (
		<div className={styles.frozen} data-board-set-up>
			<p className={styles.fill}>{t("setUpLine")}</p>
			<Button
				hierarchy="secondary"
				onClick={() => links.open({ kind: "thing", workspace, thing }, { kind: "settings" })}
			>
				{t("setUp")}
			</Button>
		</div>
	);
}
