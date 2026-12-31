// MiniMax Images on the page: the provider's Settings face (it has no view of its own): whether Pi's MiniMax login is
// there, which models it offers, and where its key comes from.

import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ImageIcon, type ThingSettingsProps, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { MINIMAX_IMAGE_MODELS, MiniMaxImages } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the Settings face reads: the provider's `info`, plain. */
const SETTINGS_READ = ["info"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, MiniMaxImages, {
		title: messages.message("kindTitle"),
		icon: ImageIcon,
		views: [],
		configuration: true,
		settings: { component: MiniMaxImagesSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});

/** The Settings face: see the file's head. */
function MiniMaxImagesSettings({ held }: ThingSettingsProps<typeof MiniMaxImages, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { status } = held.data.info;
	return (
		<Stack gap="small">
			<Text data-minimax-images-status={status}>{t(status === "signedIn" ? "signedIn" : "signedOut")}</Text>
			<Text data-minimax-images-models>
				{t("models")} {MINIMAX_IMAGE_MODELS.map(({ name }) => name).join(", ")}
			</Text>
			<Text>{t("keyNote")}</Text>
		</Stack>
	);
}
