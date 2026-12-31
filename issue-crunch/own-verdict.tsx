// The form for a person's own verdict, in place under the agents': the verdict, its text, and for a duplicate the other
// issue's number. It shows what the press does before it is pressed, as an agent's verdict does.
import { Button, Field, Form, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, type Held, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./board.module.css";
import type { BoardKind, Judged, Own } from "./contract.ts";
import { messages } from "./messages.ts";
import { Pick } from "./pick.tsx";
import { Comment, useApplyWords } from "./verdict-effect.tsx";
import { closes, commentOf, OWN_VERDICTS, type OwnVerdict, ownLacks, ownOf, startingText } from "./verdicts.ts";

/** The longest text the server takes (`Own`). */
const TEXT_MAX = 2_000;

type Props = {
	readonly held: Held<(typeof BoardKind)["contract"]>;
	readonly issue: number;
	/** The verdict the person sees and starts from; none where triage failed. */
	readonly shown: Judged | Own | undefined;
	readonly defaultBranch: string;
	readonly busy: boolean;
	readonly onClose: () => void;
};

export function OwnVerdictForm({ held, issue, shown, defaultBranch, busy, onClose }: Props) {
	const [verdict, setVerdict] = useState<OwnVerdict | undefined>(
		shown?.verdict === "unsure" ? undefined : shown?.verdict,
	);
	// What the person typed; until they do, the text follows the verdict.
	const [typed, setTyped] = useState<string>();
	const [other, setOther] = useState(shown?.duplicateOf === undefined ? "" : String(shown.duplicateOf));
	const triage = held.can.triage;
	const action = useAction(held);
	const applyWords = useApplyWords();
	const { t } = useMessages(messages);
	const evidence = typed ?? startingText(verdict, shown);
	const own = verdict === undefined ? undefined : ownOf({ verdict, evidence, duplicateOf: numberOf(other) });
	const lacks = own === undefined ? undefined : ownLacks(issue, own);
	const closing = verdict !== undefined && closes(verdict);
	const comment = own === undefined ? "" : commentOf(own, defaultBranch);
	const apply = async () => {
		if (own === undefined || lacks !== undefined) return;
		const answer = await action.run((ctx) => triage?.applyOwnVerdict({ issue, ...own, comment }, ctx));
		if (answer.kind === "done") onClose();
	};
	return (
		<Form className={styles.own} data-own-verdict={issue} onFormSubmit={() => void apply()}>
			<Stack align="stretch" gap="medium">
				{/* The press that opened the form took its button away: the focus goes on here. */}
				<Pick
					name="verdict"
					label={t("ownVerdict")}
					placeholder={t("ownPick")}
					items={OWN_VERDICTS.map((value) => ({ value, label: t(`verdict_${value}`) }))}
					value={verdict}
					onPick={setVerdict}
					autoFocus
				/>
				{verdict === "duplicate" && (
					<Field.Root name="duplicateOf">
						<Field.Label>{t("ownDuplicateOf")}</Field.Label>
						<Input autoComplete="off" inputMode="numeric" value={other} onValueChange={setOther} />
					</Field.Root>
				)}
				<Field.Root name="evidence">
					<Field.Label>{t(closing ? "ownEvidence" : "ownNote")}</Field.Label>
					<TextArea rows={4} maxLength={TEXT_MAX} value={evidence} onValueChange={setTyped} />
					<Field.Description>{t(closing ? "ownEvidenceHint" : "ownNoteHint")}</Field.Description>
				</Field.Root>
				{lacks !== undefined ? (
					<p className={styles.quiet}>{t(`ownLacks_${lacks}`)}</p>
				) : (
					comment !== "" && (
						<div className={styles.finding}>
							<Comment text={comment} />
						</div>
					)
				)}
				<ErrorLine text={action.error} />
				<div className={styles.controls}>
					<Button
						type="submit"
						pending={action.pending}
						disabled={busy || own === undefined || lacks !== undefined}
					>
						{verdict === undefined ? t("ownPick") : applyWords(verdict)}
					</Button>
					<Button hierarchy="secondary" onClick={onClose}>
						{t("cancel")}
					</Button>
				</div>
			</Stack>
		</Form>
	);
}

/** An issue's number as people type it, "12" or "#12"; `undefined`: it is none. */
function numberOf(text: string): number | undefined {
	const [, digits] = /^\s*#?([1-9]\d{0,14})\s*$/.exec(text) ?? [];
	return digits === undefined ? undefined : Number(digits);
}
