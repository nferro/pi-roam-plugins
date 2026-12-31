// The way from the board to a session of its agents, for those who may triage or code.
import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type Held, useAction, useLinks } from "@earendil-works/pi-roam/v1/web";
import type { BoardKind } from "./contract.ts";

/** Opens a session. One that is archived, as triage leaves a finished one, is brought back first. */
export function OpenSession({
	held,
	session,
	label,
}: {
	readonly held: Held<(typeof BoardKind)["contract"]>;
	readonly session: SessionId;
	readonly label: string;
}) {
	const may = held.can.triage ?? held.can.code;
	const action = useAction(held);
	const links = useLinks();
	if (session === "" || may === undefined) return null;
	const open = async () => {
		const answer = await action.run((ctx) => may.showSession({ session }, ctx));
		if (answer.kind === "done") links.open({ kind: "workspace", workspace: session });
	};
	return (
		<>
			<Button hierarchy="tertiary" pending={action.pending} onClick={open}>
				{label}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}
