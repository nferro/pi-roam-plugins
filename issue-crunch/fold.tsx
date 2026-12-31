// Something a press shows, folded at first; in the open where the page is about one issue alone.
import { Collapsible } from "@earendil-works/elanor-react";
import { ChevronRightIcon, namedContext } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, use } from "react";
import styles from "./board.module.css";

/** Whether nothing below is folded away. */
export const UnfoldedContext = namedContext<boolean>("issue-crunch.unfolded", false);

export function Fold({ title, children }: { readonly title: string; readonly children: ReactNode }) {
	if (use(UnfoldedContext)) {
		return (
			<div className={styles.unfolded}>
				<p className={styles.quiet}>{title}</p>
				{children}
			</div>
		);
	}
	return (
		<Collapsible.Root className={styles.fold}>
			<Collapsible.Trigger className={styles.more}>
				<ChevronRightIcon className={styles.arrow} aria-hidden />
				{title}
			</Collapsible.Trigger>
			<Collapsible.Panel>{children}</Collapsible.Panel>
		</Collapsible.Root>
	);
}
