// The provider on the server: one in Pi when its kind registers, no chat model, and its two image models as
// definitions. A request's key (`authorize`, the agents' Use) is exercised in the running Pi: it takes the MiniMax
// provider's own `authorize`, and the providers plugin isn't loaded here.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, until } from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { MINIMAX_IMAGE_MODELS, MiniMaxImages } from "../contract.ts";
import { minimaxImagesPlugin } from "../plugin.ts";
import server, { MINIMAX_MODEL_DEFINITIONS } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ctx = context as Ctx<PiRoamPrincipal>;

let k: KindServer<typeof MiniMaxImages>;
beforeEach(async () => {
	k = await kindServer({ name: minimaxImagesPlugin.name, root: ROOT, server }, MiniMaxImages, context);
});
afterEach(() => k.close());

/** The provider, once its kind has made it. */
async function provider() {
	const one = await k.host.get(OneThing, { kind: MiniMaxImages.name }, context);
	await until(one.thing, (thing) => thing !== "", within("the provider", ctx));
	return one.thing.value;
}

it("is made in Pi when its kind registers, with no chat model and no login of its own", async () => {
	const ann = await k.person("Ann");
	await k.holding(ann, k.pi, await provider(), async (ref) => {
		await until(ref.info!, (info) => info.status === "signInAgain", within("the status", ctx));
		assert.equal(ref.info?.value.providerName, "MiniMax Images");
		assert.deepEqual(ref.info?.value.catalog, { kind: "listed" });
		await until(ref.models!, (models) => models.rows.length === 0, within("the models", ctx));
		assert.deepEqual(ref.models?.value.rows, []);
		// Use is the agents' tick: a person reads the provider, and can't take a request's key.
		assert.equal(ref.authorize, undefined);
	});
});

it("offers its two image models as definitions, and nothing else", async () => {
	assert.deepEqual(await MINIMAX_MODEL_DEFINITIONS.typed!("" as never, ctx), [
		{
			type: "image",
			model: "MiniMax-H3-Image",
			name: "MiniMax H3 Image",
			input: ["text", "image"],
			output: ["image"],
		},
		{
			type: "image",
			model: "MiniMax-H3-Image-Highspeed",
			name: "MiniMax H3 Image Highspeed",
			input: ["text", "image"],
			output: ["image"],
		},
	]);
	for (const model of MINIMAX_IMAGE_MODELS) {
		assert.deepEqual(await MINIMAX_MODEL_DEFINITIONS.definition("" as never, model.id as ModelId, ctx), model);
	}
	assert.equal(await MINIMAX_MODEL_DEFINITIONS.definition("" as never, "MiniMax-M4" as ModelId, ctx), undefined);
});
