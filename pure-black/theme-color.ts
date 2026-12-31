// The browser's bar colour in dark mode, pure black: a script the page runs in its head, before its first paint, so
// the bar is black from the first frame (a phone's status bar, the installed app's bar).

/**
 * The script: while the page is dark (the person's choice of dark, or the device's dark scheme when the person chose
 * System) a `theme-color` tag of its own, `#000000`, is first in the head, ahead of the brand's `#1b1b1b` for dark and
 * of the one the chrome plugin puts there for a chosen theme: the browser takes the first that applies. It follows
 * the page afterwards: the chrome sets `data-color-scheme` on `<html>` when the person picks a theme, the device may
 * switch its scheme, and another script may put a tag of its own in the head (the chrome's, for a chosen theme): the
 * tag goes back to the front whenever one lands ahead of it. In light the tag is gone. A classic script sharing the
 * page's globals: an IIFE, so its names meet no other's.
 */
export const THEME_COLOR_SCRIPT = `(() => {
	const root = document.documentElement;
	const scheme = matchMedia("(prefers-color-scheme: dark)");
	const tag = document.createElement("meta");
	tag.name = "theme-color";
	const paint = () => {
		const chosen = root.dataset.colorScheme;
		if (!(chosen === "dark" || (chosen === undefined && scheme.matches))) {
			tag.remove();
			return;
		}
		// The person's dark has no media query (it is dark whatever the device says); the device's has, so that a
		// device switching to light stops matching it.
		if (chosen === "dark") tag.removeAttribute("media");
		else tag.setAttribute("media", "(prefers-color-scheme: dark)");
		tag.content = "#000000";
		if (document.head.firstChild !== tag) document.head.prepend(tag);
	};
	paint();
	const again = () => paint();
	new MutationObserver(again).observe(root, { attributes: true, attributeFilter: ["data-color-scheme"] });
	new MutationObserver(again).observe(document.head, { childList: true });
	scheme.addEventListener("change", paint);
})();`;
