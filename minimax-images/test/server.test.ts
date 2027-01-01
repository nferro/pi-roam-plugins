// The provider on the server: one in Pi when its kind registers, no chat model, its two image models as definitions,
// and held by a session's agents, who have no role at Pi's root.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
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

it("is held by a session's agents, and refuses a key in its own words while no MiniMax login reaches them", async () => {
	const session = "01900000-0000-7000-8000-000000000001" as SessionId;
	const workspace = await k.workspace(session);
	await k.holding({ kind: "worker", session }, workspace, await provider(), async (ref, held) => {
		assert.notEqual(ref.authorize, undefined);
		await refused(ref.authorize!({}, held), "invalid", "notSignedIn");
	});
});
