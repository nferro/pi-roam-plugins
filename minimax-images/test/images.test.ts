// The MiniMax H3 Image API: what it sends and how it reads the answers. No network, no key: every call's fetch is a mock.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ImagesOptions } from "@earendil-works/pi-roam/v1/worker";
import { MINIMAX_IMAGE_MODELS } from "../contract.ts";
import { generateImages } from "../images.ts";

const [model, highspeed] = MINIMAX_IMAGE_MODELS;
if (model === undefined || highspeed === undefined) throw new Error("the two H3 Image models are missing");
const JPEG = "/9j/4AAQSkZJRgABAQEASABIAAD/";
const PNG = "iVBORw0KGgo=";

/** A fetch that answers once with `status` and `body`, remembering what it was called with. */
function mockFetch(status: number, body: unknown) {
	const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
	const fetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		calls.push({ url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body)) });
		if (init?.signal?.aborted) throw new DOMException("The operation was aborted", "AbortError");
		return new Response(typeof body === "string" ? body : JSON.stringify(body), {
			status,
			headers: { "content-type": "application/json" },
		});
	};
	return { fetch, calls };
}

const options = (fetch: typeof globalThis.fetch, extra: Partial<ImagesOptions> = {}): ImagesOptions => ({
	apiKey: "test-key",
	fetch,
	timeoutMs: 1000,
	...extra,
});
const text = (value: string) => ({ type: "text" as const, text: value });

describe("the models", () => {
	it("are the two H3 Image models of the MiniMax provider", () => {
		assert.deepEqual(
			MINIMAX_IMAGE_MODELS.map(({ id }) => id),
			["MiniMax-H3-Image", "MiniMax-H3-Image-Highspeed"],
		);
		for (const image of MINIMAX_IMAGE_MODELS) {
			assert.equal(image.type, "image");
			assert.equal(image.provider, "minimax");
			assert.equal(image.api, "minimax-images");
			assert.deepEqual(image.input, ["text", "image"]);
			assert.deepEqual(image.output, ["image"]);
		}
	});
});

describe("text-to-image", () => {
	it("posts to /v1/images/generations with the bearer key, and answers the image, its id and its usage", async () => {
		const { fetch, calls } = mockFetch(200, {
			created: 1792308678,
			data: [{ b64_json: JPEG, size: "2720x1536", revised_prompt: "a calm sea" }],
			output_format: "jpeg",
			usage: {
				generated_images: 1,
				total_tokens: 7254,
				input_tokens: 3174,
				output_tokens: 4080,
				input_tokens_details: { text_tokens: 3174, image_tokens: 0 },
				output_tokens_details: { image_tokens: 4080 },
			},
			request_id: "021792308678142a2c883cf675b9804d",
		});
		const result = await generateImages(
			model,
			{ input: [text("a calm sea"), text("at dusk")] },
			options(fetch, { aspectRatio: "16:9", size: "2K" }),
		);
		assert.equal(result.stopReason, "stop", result.errorMessage);
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.url, "https://api.minimax.io/v1/images/generations");
		assert.deepEqual(calls[0]?.init.headers, {
			authorization: "Bearer test-key",
			"content-type": "application/json",
		});
		assert.deepEqual(calls[0]?.body, {
			model: "MiniMax-H3-Image",
			prompt: "a calm sea\n\nat dusk",
			n: 1,
			response_format: "b64_json",
			output_format: "jpeg",
			area: "2K",
			aspect_ratio: "16:9",
		});
		assert.deepEqual(result.output, [{ type: "image", mimeType: "image/jpeg", data: JPEG }]);
		assert.equal(result.responseId, "021792308678142a2c883cf675b9804d");
		assert.deepEqual(
			{
				input: result.usage?.input,
				output: result.usage?.output,
				imageOutput: result.usage?.imageOutput,
				totalTokens: result.usage?.totalTokens,
			},
			{ input: 3174, output: 4080, imageOutput: 4080, totalTokens: 7254 },
		);
		// $2.30 per million input tokens, $3.80 per million output image tokens.
		assert.ok(Math.abs((result.usage?.cost.total ?? 0) - (3174 * 2.3 + 4080 * 3.8) / 1e6) < 1e-9);
	});

	it("costs the highspeed model at its own output rate", async () => {
		const { fetch } = mockFetch(200, {
			data: [{ b64_json: JPEG }],
			output_format: "jpeg",
			usage: { input_tokens: 1000, output_tokens: 2000, output_tokens_details: { image_tokens: 2000 } },
		});
		const result = await generateImages(highspeed, { input: [text("a calm sea")] }, options(fetch));
		assert.equal(result.stopReason, "stop", result.errorMessage);
		assert.ok(Math.abs((result.usage?.cost.total ?? 0) - (1000 * 2.3 + 2000 * 7.6) / 1e6) < 1e-9);
	});

	it("sends a WIDTHxHEIGHT size as size, with neither area nor aspect ratio", async () => {
		const { fetch, calls } = mockFetch(200, { data: [{ b64_json: JPEG }] });
		const result = await generateImages(
			model,
			{ input: [text("a calm sea")] },
			options(fetch, { size: "2720x1536", aspectRatio: "16:9" }),
		);
		assert.equal(result.stopReason, "stop", result.errorMessage);
		assert.equal(calls[0]?.body.size, "2720x1536");
		assert.equal(calls[0]?.body.area, undefined);
		assert.equal(calls[0]?.body.aspect_ratio, undefined);
	});

	it("reaches the same endpoint from MiniMax's chat address", async () => {
		const { fetch, calls } = mockFetch(200, { data: [{ b64_json: JPEG }] });
		await generateImages(
			{ ...model, baseUrl: "https://api.minimax.io/anthropic" },
			{ input: [text("x")] },
			options(fetch),
		);
		assert.equal(calls[0]?.url, "https://api.minimax.io/v1/images/generations");
	});

	it("sends the call's headers beside the bearer key, whatever their case", async () => {
		const { fetch, calls } = mockFetch(200, { data: [{ b64_json: JPEG }] });
		const result = await generateImages(
			model,
			{ input: [text("a calm sea")] },
			options(fetch, { headers: { Authorization: "Bearer other", "X-Trace": "abc" } }),
		);
		assert.equal(result.stopReason, "stop", result.errorMessage);
		// The caller's own spelling of the name stays; no second, lower-case authorization is sent.
		assert.deepEqual(calls[0]?.init.headers, {
			Authorization: "Bearer other",
			"content-type": "application/json",
			"X-Trace": "abc",
		});
	});
});

describe("image edits", () => {
	it("post the reference images to /v1/images/edits as data URIs", async () => {
		const { fetch, calls } = mockFetch(200, { data: [{ b64_json: PNG }], output_format: "png" });
		const result = await generateImages(
			model,
			{ input: [{ type: "image", mimeType: "image/png", data: PNG }, text("make it dusk")] },
			options(fetch),
		);
		assert.equal(result.stopReason, "stop", result.errorMessage);
		assert.equal(calls[0]?.url, "https://api.minimax.io/v1/images/edits");
		assert.deepEqual(calls[0]?.body.images, [{ image_url: `data:image/png;base64,${PNG}` }]);
		assert.deepEqual(result.output, [{ type: "image", mimeType: "image/png", data: PNG }]);
	});

	it("are refused for a model that takes no image, and for a type the endpoint doesn't take", async () => {
		const { fetch, calls } = mockFetch(200, { data: [] });
		const noImages = await generateImages(
			{ ...model, input: ["text"] },
			{ input: [{ type: "image", mimeType: "image/png", data: PNG }, text("x")] },
			options(fetch),
		);
		assert.equal(noImages.stopReason, "error");
		assert.match(noImages.errorMessage ?? "", /does not support image input/);
		const gif = await generateImages(
			model,
			{ input: [{ type: "image", mimeType: "image/gif", data: "R0lGOD" }, text("x")] },
			options(fetch),
		);
		assert.match(gif.errorMessage ?? "", /JPEG, PNG, WebP, HEIC or HEIF/);
		assert.equal(calls.length, 0);
	});
});

describe("a call that fails", () => {
	it("tells a failed image beside the ones that worked", async () => {
		const { fetch } = mockFetch(200, {
			data: [{ b64_json: JPEG }, { error: { code: "1027", message: "output image failed content safety check" } }],
			output_format: "jpeg",
		});
		const result = await generateImages(model, { input: [text("a calm sea")] }, options(fetch));
		assert.equal(result.stopReason, "stop", result.errorMessage);
		assert.equal(result.output.length, 2);
		assert.equal(result.output[0]?.type, "image");
		assert.match(
			result.output[1]?.type === "text" ? result.output[1].text : "",
			/image 2: output image failed content safety check \(1027\)/,
		);
	});

	it("is an error when no image came", async () => {
		const { fetch } = mockFetch(200, {
			data: [{ error: { code: "1026", message: "prompt failed the content safety check" } }],
		});
		const result = await generateImages(model, { input: [text("a calm sea")] }, options(fetch));
		assert.equal(result.stopReason, "error");
		assert.deepEqual(result.output, []);
		assert.match(
			result.errorMessage ?? "",
			/generated no image: image 1: prompt failed the content safety check \(1026\)/,
		);
	});

	it("answers the provider's message for an HTTP error, and is not retried", async () => {
		const { fetch, calls } = mockFetch(401, {
			error: { type: "authentication_error", message: "invalid api key (2049)", http_code: "401" },
		});
		const result = await generateImages(model, { input: [text("a calm sea")] }, options(fetch));
		assert.equal(result.stopReason, "error");
		assert.equal(result.errorMessage, "MiniMax Images returned 401: invalid api key (2049)");
		assert.equal(calls.length, 1);
		const server = mockFetch(500, { error: { type: "server_error", message: "internal error (1000)" } });
		const failed = await generateImages(model, { input: [text("a calm sea")] }, options(server.fetch));
		assert.equal(failed.stopReason, "error");
		assert.equal(failed.errorMessage, "MiniMax Images returned 500: internal error (1000)");
		assert.equal(server.calls.length, 1);
	});

	it("is refused before it is sent without a prompt, with an unknown size, or without a key", async () => {
		const { fetch, calls } = mockFetch(200, { data: [] });
		assert.match(
			(await generateImages(model, { input: [text("  ")] }, options(fetch))).errorMessage ?? "",
			/requires a text prompt/,
		);
		assert.match(
			(await generateImages(model, { input: [text("x")] }, options(fetch, { size: "8K" }))).errorMessage ?? "",
			/size of 1K, 2K, 4K or WIDTHxHEIGHT/,
		);
		assert.match(
			(await generateImages(model, { input: [text("x")] }, { fetch, timeoutMs: 1000 })).errorMessage ?? "",
			/No API key for provider: minimax/,
		);
		assert.equal(calls.length, 0);
	});

	it("is reported as aborted when the caller stopped it", async () => {
		const controller = new AbortController();
		controller.abort();
		const { fetch } = mockFetch(200, { data: [{ b64_json: JPEG }] });
		const result = await generateImages(model, { input: [text("x")] }, options(fetch, { signal: controller.signal }));
		assert.equal(result.stopReason, "aborted");
	});
});
