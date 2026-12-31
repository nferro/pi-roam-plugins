// The plugin's texts people read: the provider's name and the words of its refusals.

import { minimaxImagesPlugin } from "./plugin.ts";

export const messages = minimaxImagesPlugin.messages({
	en: {
		kindTitle: "MiniMax Images",
		providerName: "MiniMax Images",
		notSignedIn:
			"MiniMax Images uses Pi's MiniMax login, and this Pi has no MiniMax provider signed in at its top level.",
		needsModel:
			"MiniMax Images uses Pi's MiniMax login, and the MiniMax provider has a configuration of its own, so its key is not shared.",
		notShared: "MiniMax Images uses Pi's MiniMax login, which does not reach this session.",
		signInAgain: "MiniMax Images has no sign-in of its own: sign in to MiniMax in Settings.",
		nothingToRefresh: "MiniMax Images has no catalog to refresh.",
		signedIn: "Signed in through Pi's MiniMax login.",
		signedOut: "No MiniMax login at this Pi's top level: sign in to MiniMax in Settings.",
		models: "Image models:",
		keyNote: "The key is MiniMax's own: sign in again or change it in the MiniMax provider's settings.",
	},
	de: {
		kindTitle: "MiniMax Bilder",
		providerName: "MiniMax Bilder",
		notSignedIn:
			"MiniMax Bilder nutzt Pis MiniMax-Anmeldung, und diese Pi hat keinen MiniMax-Anbieter auf oberster Ebene angemeldet.",
		needsModel:
			"MiniMax Bilder nutzt Pis MiniMax-Anmeldung, und der MiniMax-Anbieter hat eine eigene Konfiguration, deshalb wird sein Schlüssel nicht geteilt.",
		notShared: "MiniMax Bilder nutzt Pis MiniMax-Anmeldung, die diese Sitzung nicht erreicht.",
		signInAgain: "MiniMax Bilder hat keine eigene Anmeldung: melden Sie sich in den Einstellungen bei MiniMax an.",
		nothingToRefresh: "MiniMax Bilder hat keinen Katalog zum Aktualisieren.",
		signedIn: "Angemeldet über Pis MiniMax-Anmeldung.",
		signedOut:
			"Keine MiniMax-Anmeldung auf oberster Ebene dieser Pi: melden Sie sich in den Einstellungen bei MiniMax an.",
		models: "Bildmodelle:",
		keyNote:
			"Der Schlüssel ist der von MiniMax: melden Sie sich neu an oder ändern Sie ihn in den Einstellungen des MiniMax-Anbieters.",
	},
});
