// What applying a verdict does, as the page says it: the button that does it and the comment it posts. An agent's verdict
// and a person's own are shown through the same two; what they say is decided in `verdicts.ts`.
import { Blockquote } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./board.module.css";
import { messages } from "./messages.ts";
import { effectOf, type Verdict } from "./verdicts.ts";

/** Names the button that applies a verdict by what it does. */
export function useApplyWords(): (verdict: Verdict) => string {
	const { t } = useMessages(messages);
	return (verdict) => {
		const effect = effectOf(verdict);
		return effect.kind === "label" ? t("apply_label", effect.label) : t(`apply_${closingOrHold(verdict)}`);
	};
}

/** The verdicts whose button is named by themselves, not by a label. */
function closingOrHold(verdict: Verdict): "done" | "obsolete" | "duplicate" | "hold" {
	return verdict === "done" || verdict === "obsolete" || verdict === "duplicate" ? verdict : "hold";
}

/** The comment a close posts, word for word. */
export function Comment({ text }: { readonly text: string }) {
	const { t } = useMessages(messages);
	return (
		<>
			<p className={styles.quiet}>{t("commentAs")}</p>
			<Blockquote className={styles.comment} data-comment>
				{text}
			</Blockquote>
		</>
	);
}
