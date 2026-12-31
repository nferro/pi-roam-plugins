// One model with its thinking level in the board's Settings, changed at once: triage's looks and the reviews' choose theirs
// through it.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, RowHeading, RowList } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";

export function ModelRows({
	title,
	workspace,
	value,
	onPick,
	error,
}: {
	readonly title: string;
	readonly workspace: WorkspaceId;
	readonly value: ModelChoice | null;
	/** Without it the choice only shows. */
	readonly onPick: ((model: ModelChoice | null) => void) | undefined;
	/** Why the last pick was not taken. */
	readonly error: Parameters<typeof ErrorLine>[0]["text"];
}) {
	const models = useSessionModels(workspace, "new");
	const failure = models.kind === "failed" ? models.error : models.kind === "unavailable" ? models.why : undefined;
	return (
		<>
			<RowHeading>{title}</RowHeading>
			<RowList>
				<ModelPicker
					models={models.kind === "ready" ? models.rows : undefined}
					value={value}
					variant="rows"
					{...(onPick === undefined ? {} : { onChange: onPick, onNone: () => onPick(null) })}
				/>
			</RowList>
			<ErrorLine text={error ?? failure} />
		</>
	);
}
