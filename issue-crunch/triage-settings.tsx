// The board's Settings for its default branch and triage: whether that branch is frozen, and the models that judge, one for
// triage and one for the second look.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, RowList, RowNote, SwitchRow, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SettingsProps as Props } from "./board-settings.tsx";
import type { Look } from "./contract.ts";
import { messages } from "./messages.ts";
import { ModelRows } from "./model-rows.tsx";

export function TriageSettings({ workspace, held, readOnly }: Props) {
	const { t } = useMessages(messages);
	return (
		<div data-triage-settings>
			<FreezeSwitch held={held} readOnly={readOnly} />
			<RowNote>{t("modelsNote")}</RowNote>
			<LookModel look="first" title={t("modelFirst")} workspace={workspace} held={held} readOnly={readOnly} />
			<LookModel look="second" title={t("modelSecond")} workspace={workspace} held={held} readOnly={readOnly} />
		</div>
	);
}

/** The freeze, named after the branch once GitHub said which it is; switched at once by those who may. */
function FreezeSwitch({ held, readOnly }: Pick<Props, "held" | "readOnly">) {
	const freeze = readOnly ? undefined : held.can.freeze;
	const { snapshot, frozen } = held.data;
	const action = useAction(held);
	const { t } = useMessages(messages);
	if (snapshot === null) return null;
	return (
		<>
			<RowList>
				<SwitchRow
					label={t("branchFrozen", snapshot.defaultBranch)}
					description={t("freezeHint")}
					checked={frozen}
					disabled={action.pending}
					onChange={
						freeze === undefined
							? undefined
							: (on) => void action.run((ctx) => freeze.setFrozen({ frozen: on }, ctx))
					}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}

/** One look's model and thinking level, changed at once for those who may triage. */
function LookModel({
	look,
	title,
	workspace,
	held,
	readOnly,
}: Pick<Props, "workspace" | "held" | "readOnly"> & { readonly look: Look; readonly title: string }) {
	const triage = readOnly ? undefined : held.can.triage;
	const action = useAction(held);
	// The latest pick wins, also while one before it is still out.
	const set = (model: ModelChoice | null) =>
		void action.overlap((ctx) => triage?.setTriageModel({ look, model }, ctx));
	return (
		<ModelRows
			title={title}
			workspace={workspace}
			value={held.data.triageModels[look]}
			onPick={triage === undefined ? undefined : set}
			error={action.error}
		/>
	);
}
