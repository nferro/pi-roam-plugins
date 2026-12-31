// The board's Settings for reviews: the model that reviews a pull request, and the one that checks what became of its findings.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { RowHeading, RowNote, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SettingsProps as Props } from "./board-settings.tsx";
import type { ReviewLook } from "./contract.ts";
import { messages } from "./messages.ts";
import { ModelRows } from "./model-rows.tsx";

export function ReviewSettings(props: Props) {
	const { t } = useMessages(messages);
	return (
		<div data-review-settings>
			<RowHeading>{t("reviews")}</RowHeading>
			<RowNote>{t("reviewModelsNote")}</RowNote>
			<LookModel {...props} look="review" title={t("modelReview")} />
			<LookModel {...props} look="recheck" title={t("modelRecheck")} />
		</div>
	);
}

function LookModel({
	look,
	title,
	workspace,
	held,
	readOnly,
}: Pick<Props, "workspace" | "held" | "readOnly"> & { readonly look: ReviewLook; readonly title: string }) {
	const code = readOnly ? undefined : held.can.code;
	const action = useAction(held);
	// The latest pick wins, also while one before it is still out.
	const set = (model: ModelChoice | null) => void action.overlap((ctx) => code?.setReviewModel({ look, model }, ctx));
	return (
		<ModelRows
			title={title}
			workspace={workspace}
			value={held.data.reviewModels[look]}
			onPick={code === undefined ? undefined : set}
			error={action.error}
		/>
	);
}
