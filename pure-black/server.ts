// The plugin on the server: the head script that keeps the browser's bar pure black in dark mode (`theme-color.ts`).
// Nothing else: the page's colours are the stylesheet's (`pure-black.css`), and the terminals' are the terminals
// plugin's.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { PageHeadScripts } from "@earendil-works/pi-roam/v1/server";
import { THEME_COLOR_SCRIPT } from "./theme-color.ts";

export default defineFacet((_host, self) => {
	self.contribute(PageHeadScripts, { source: THEME_COLOR_SCRIPT, when: "always" });
});
