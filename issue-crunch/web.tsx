// The board on the page: the kind's title, icon, one view and Settings part, a board offered in projects and sessions, the links to
// one that answers have, its texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { BuildIcon, pageHold, thingPage } from "@earendil-works/pi-roam/v1/web";
import { BoardLinks } from "./board-links.tsx";
import { BoardRoute } from "./board-route.ts";
import { BoardSettings, SETTINGS_READ } from "./board-settings.tsx";
import { BOARD_READ, BoardScreen } from "./board-view.tsx";
import { BoardKind, BoardView } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: BuildIcon,
		views: [
			{
				id: BoardView,
				title: messages.message("view"),
				area: "main",
				component: BoardScreen,
				route: BoardRoute,
				read: BOARD_READ,
			},
		],
		settings: { component: BoardSettings, read: SETTINGS_READ },
	});
	pageHold(self, BoardLinks);
	self.contribute(Translations, messages.translations);
});
