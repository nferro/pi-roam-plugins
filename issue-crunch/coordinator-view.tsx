// The coordinator on the board's page: the button that opens its session, made or brought back if need be, and in the Settings the
// way to start afresh with another.
import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	RowHeading,
	RowNote,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import styles from "./board.module.css";
import type { SettingsProps } from "./board-settings.tsx";
import type { BoardKind } from "./contract.ts";
import { messages } from "./messages.ts";

type HeldBoard = Held<(typeof BoardKind)["contract"]>;

/** Asks the server for a session, and opens the one it answers. */
function useOpening(held: HeldBoard) {
	const action = useAction(held);
	const links = useLinks();
	const open = async (ask: Parameters<typeof action.run<SessionId>>[0]) => {
		const answer = await action.run(ask);
		if (answer.kind === "done") links.open({ kind: "workspace", workspace: answer.value });
	};
	return { open, pending: action.pending, error: action.error };
}

/** Opens the board's coordinator, for those who may have agents work. */
export function CoordinatorButton({ held }: { readonly held: HeldBoard }) {
	const code = held.can.code;
	const { open, pending, error } = useOpening(held);
	const { t } = useMessages(messages);
	if (code === undefined) return null;
	return (
		<>
			<Button hierarchy="secondary" pending={pending} onClick={() => open((ctx) => code.openCoordinator({}, ctx))}>
				{t("coordinator")}
			</Button>
			<ErrorLine text={error} />
		</>
	);
}

/** What the coordinator is, and a new one in place of the one there is. */
export function CoordinatorSettings({ held, readOnly }: Pick<SettingsProps, "held" | "readOnly">) {
	const code = readOnly ? undefined : held.can.code;
	const { coordinator } = held.data;
	const { open, pending, error } = useOpening(held);
	const { t } = useMessages(messages);
	return (
		<div data-coordinator-settings>
			<RowHeading>{t("coordinator")}</RowHeading>
			<RowNote>{t("coordinatorNote")}</RowNote>
			{coordinator === "" ? (
				<RowNote>{t("coordinatorNone")}</RowNote>
			) : (
				code !== undefined && (
					<>
						<RowNote>{t("coordinatorAfreshNote")}</RowNote>
						<div className={styles.controls}>
							<Button
								hierarchy="tertiary"
								pending={pending}
								onClick={() => open((ctx) => code.renewCoordinator({ seen: coordinator }, ctx))}
							>
								{t("coordinatorAfresh")}
							</Button>
						</div>
						<ErrorLine text={error} />
					</>
				)
			)}
		</div>
	);
}
