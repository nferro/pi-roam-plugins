import styles from "./board.module.css";

/** The end of what a command said, or commands to copy, as plain text (`""`: nothing). */
export function CommandOutput({ text }: { readonly text: string }) {
	if (text === "") return null;
	return (
		// Scrolls by itself, so it can be reached with the keys too.
		// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region
		<pre className={styles.output} tabIndex={0}>
			{text}
		</pre>
	);
}
