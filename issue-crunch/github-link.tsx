import { Link } from "@earendil-works/elanor-react";
import type { ReactNode } from "react";
import styles from "./board.module.css";

/** A link to GitHub, in a tab of its own: the board stays where it is. */
export function GitHubLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
	return (
		<Link href={href} target="_blank" rel="noreferrer" variant="inherit" className={styles.link}>
			{children}
		</Link>
	);
}
