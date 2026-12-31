// The MiniMax Images provider (`ferro.minimax-images.provider`): a model provider whose models are MiniMax's H3 Image
// models, for the Model tools plugin's `generate_images`. It has no sign-in of its own: every request takes the key of
// Pi's MiniMax provider (see `server.ts`). Data only: every facet imports it.

import type { KindName } from "@earendil-works/pi-roam/v1";
import { type ModelId, ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import type { ImageModel } from "@earendil-works/pi-roam/v1/worker";
import { minimaxImagesPlugin } from "./plugin.ts";

/**
 * The provider: one in Pi, seeded when the kind registers and fixed there. It offers no chat model, so it never
 * shows in a model picker; its image models are listed by `models({ type: "image" })`.
 */
export const MiniMaxImages = minimaxImagesPlugin.thing("provider", {
	implements: ModelProvider,
	version: 2,
	// The interface's ticks alone: Read for people, Use for agents, Manage for its Admins.
	ticks: {},
	seed: { name: "MiniMax Images", input: {} },
});

/** The pi-ai provider id of its models: MiniMax's own, whose API and key they use. */
export const MINIMAX_PROVIDER = "minimax" as ProviderTypeId;

/** The kind of Pi's MiniMax provider, whose login this one takes. */
export const MINIMAX_KIND = "pi.providers.minimax" as KindName;

/** The image API of the models (`images.ts`). */
export const MINIMAX_IMAGES_API = "minimax-images";

/** The root of MiniMax's API: the image endpoints live under `/v1` beside the chat API's `/anthropic`. */
export const MINIMAX_API_ROOT = "https://api.minimax.io/v1";

/**
 * The models, as pi-ai's image models (plain JSON). `imageOutput` is USD per million output image tokens, `input` per
 * million input tokens (text and reference images alike); https://platform.minimax.io/docs/pricing/overview.
 */
export const MINIMAX_IMAGE_MODELS: readonly ImageModel<typeof MINIMAX_IMAGES_API>[] = [
	imageModel("MiniMax-H3-Image", "MiniMax H3 Image", 3.8),
	imageModel("MiniMax-H3-Image-Highspeed", "MiniMax H3 Image Highspeed", 7.6),
];

/** The models as `ModelDefinitions`' `typed` lists them. */
export const MINIMAX_TYPED = MINIMAX_IMAGE_MODELS.map((model) => ({
	type: model.type,
	model: model.id as ModelId,
	name: model.name,
	input: [...model.input],
	output: [...model.output],
}));

/** `id` as an image model of this provider. */
function imageModel(id: string, name: string, imageOutput: number): ImageModel<typeof MINIMAX_IMAGES_API> {
	return {
		type: "image",
		id: id as ModelId,
		name,
		api: MINIMAX_IMAGES_API,
		provider: MINIMAX_PROVIDER,
		baseUrl: MINIMAX_API_ROOT,
		// Text-to-image, and image edits with reference images (`generate_images`' image blocks).
		input: ["text", "image"],
		output: ["image"],
		cost: { input: 2.3, output: 0, cacheRead: 0, cacheWrite: 0, imageOutput },
		inputLimits: { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4718592, jpegQuality: 80 } } },
	};
}
