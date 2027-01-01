// MiniMax Images on the server: the provider's one thing in Pi, its image models' definitions, and `authorize`, which
// gives one request the key of Pi's MiniMax provider. It keeps no credential of its own and reads nobody's: the key
// comes from the MiniMax provider's own `authorize`, under the caller's right to use that login.

import {
	type Ctx,
	constant,
	defineFacet,
	idOf,
	invalid,
	type JsonValue,
	type PiRoamPrincipal,
	ThingsList,
	untilAborted,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelInfo,
	ModelProvider,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import { thingAs, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type ModelDefinitionSource,
	ModelDefinitions,
	ModelRows,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { MINIMAX_IMAGE_MODELS, MINIMAX_KIND, MINIMAX_PROVIDER, MINIMAX_TYPED, MiniMaxImages } from "./contract.ts";
import { messages } from "./messages.ts";
import { minimaxImagesPlugin } from "./plugin.ts";

/** The provider's prompt cache settings: pi's defaults until its Manage changes them (no model of its own has a cache). */
const PromptCacheValue = minimaxImagesPlugin.thingValue(MiniMaxImages, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** Its models are listed: two image models, no chat model. */
const LISTED = { kind: "listed" } as const;

/** No chat model: the provider is never in a model picker. Never changed. */
const NO_MODELS: ModelInfo[] = [];

/** No live catalog: nothing to refresh. Never changed. */
const NO_REFRESH: ModelsRefreshedAt = { kind: "none" };

/** The provider's chat models as rows, for its `models` list (none: it is an image provider). */
const MiniMaxImagesRows = minimaxImagesPlugin.local("model-rows", {
	version: 1,
	params: {},
	members: { rows: ModelRows },
});

/**
 * Pi's MiniMax providers as seen from `workspace`, by whoever asks: only those that reach it, nearest last. Never asked
 * of Pi's root: a session's agents have no role there, and an object that can't be made for them is never held.
 */
const loginsAt = (workspace: WorkspaceId) => ({ workspace, kind: MINIMAX_KIND, from: "" }) as const;

export default defineFacet((host, self) => {
	host.serve(MiniMaxImagesRows, (_params, object) => ({ rows: modelRows(object, constant(NO_MODELS)) }));
	thingServer(host, MiniMaxImages, {
		values: [PromptCacheValue],
		implement: ({ thing, workspace, self: object }) => {
			const promptCache = PromptCacheValue.at(object, thing);
			// Whether a MiniMax provider reaches this place, followed for the status line: a plain member may not
			// read a list itself, so a live routine follows it and writes what `info` reads.
			const logins = object.get(ThingsList, loginsAt(workspace));
			const status = object.writable<"signedIn" | "signInAgain">("signInAgain");
			object.onLive(async (context) => {
				const list = await logins.list.watch(context);
				const publish = async () => {
					status.set(list.value.rows.some((row) => !row.hidden) ? "signedIn" : "signInAgain");
				};
				try {
					list.start(publish);
					publish();
					await untilAborted(context);
				} finally {
					await list.stop();
				}
			});
			const asProvider = thingAs(object, ModelProvider);
			return {
				info: object.derive(
					[status],
					([now]): ModelProviderInfo => ({
						providerType: MINIMAX_PROVIDER,
						providerName: "MiniMax Images",
						method: "api_key",
						status: now,
						catalog: LISTED,
					}),
				),
				// Read whole: no chat model.
				models: object.list("models", object.get(MiniMaxImagesRows, {}).rows).value,
				authorize: async (_args, ctx): Promise<RequestAuth> => {
					const login = await miniMaxLogin(workspace, ctx);
					const held = await asProvider({ workspace, thing: login }, ctx);
					try {
						const authorize = held.authorize;
						if (authorize === undefined) throw refusal("notShared");
						return await authorize({}, ctx);
					} catch (error) {
						// A MiniMax provider with a configuration of its own answers only a request naming its model
						// (`pi.providers.needs-model`): then its key is not shared, and this provider says so.
						const code = (error as { readonly code?: unknown }).code;
						if (
							code === "pi.providers.needs-model" ||
							(error instanceof Error && error.message.includes("needs-model"))
						) {
							throw refusal("needsModel");
						}
						throw error;
					} finally {
						held.release();
					}
				},
				signInAgain: async () => {
					throw invalid("args", "ferro.minimax-images: no sign-in of its own", {
						message: messages.message("signInAgain"),
					});
				},
				modelsRefreshedAt: constant(NO_REFRESH),
				refreshModels: async () => {
					throw invalid("args", "ferro.minimax-images: no catalog", {
						message: messages.message("nothingToRefresh"),
					});
				},
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});
	self.contribute(ModelDefinitions, [MINIMAX_MODEL_DEFINITIONS]);
});

/** The kind's model definitions: model `model` as pi-ai's definition (plain JSON), and the image models it offers. */
export const MINIMAX_MODEL_DEFINITIONS: ModelDefinitionSource = {
	kind: MiniMaxImages.name,
	definition: async (_thing, model) => MINIMAX_IMAGE_MODELS.find(({ id }) => id === model) as JsonValue | undefined,
	typed: async () => MINIMAX_TYPED,
};

/** The MiniMax provider nearest `workspace` whose login a request takes, as a model provider's id. */
async function miniMaxLogin(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, loginsAt(workspace));
	// The list is sent only while followed: one look, then let go.
	const listed = await things.list.watch(ctx);
	const row = listed.value.rows.findLast((candidate) => !candidate.hidden);
	await listed.stop();
	const login = row === undefined ? undefined : idOf(ModelProvider, row);
	if (login === undefined) throw refusal("notSignedIn");
	return login;
}

/** A refusal in the plugin's own words (the person's, in `details.message`). */
function refusal(key: "notSignedIn" | "needsModel" | "notShared") {
	return invalid("args", `ferro.minimax-images: ${key}`, { message: messages.message(key) });
}
