// MiniMax Images on a session's worker: the kind, and the request code the model provider's image calls run through.
// The worker never holds the key: each request's auth comes from the server (`authorize`), as for any model provider.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { createProvider, type Provider } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import {
	MINIMAX_API_ROOT,
	MINIMAX_IMAGE_MODELS,
	MINIMAX_IMAGES_API,
	MINIMAX_PROVIDER,
	MiniMaxImages,
} from "./contract.ts";
import { generateImages } from "./images.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, MiniMaxImages);
	self.contribute(ModelProviderCode, [{ kind: MiniMaxImages.name, load: async () => imagesProvider() }]);
});

/** The provider's request code: pi-ai's provider made of the image models and the image API, and no chat API. */
export function imagesProvider(): Provider {
	return createProvider({
		id: MINIMAX_PROVIDER,
		name: "MiniMax Images",
		baseUrl: MINIMAX_API_ROOT,
		// The held provider's own `auth` is what a request takes its key from; this one is never resolved.
		auth: { apiKey: { name: "MiniMax API key", resolve: async () => undefined } },
		models: MINIMAX_IMAGE_MODELS,
		images: { [MINIMAX_IMAGES_API]: { generateImages } },
	});
}
