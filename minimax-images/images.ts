// MiniMax H3 Image generation, as a pi-ai image API (`minimax-images`).
//
// Text-to-image goes to `POST /v1/images/generations`; a call that carries reference images goes to
// `POST /v1/images/edits` (1 to 16 of them, as data URIs). Both answer JSON with `data[]` when `stream` is off.
//
// Reference: https://platform.minimax.io/docs/api-reference/image-generation-h3-generations
//            https://platform.minimax.io/docs/api-reference/image-generation-h3-edits
//
// It imports nothing at run time, so the server's and the page's checks and the worker's requests share one file.

import type {
	AssistantImages,
	ImageModel,
	ImagesContext,
	ImagesOptions,
	Usage,
} from "@earendil-works/pi-roam/v1/worker";

const LABEL = "MiniMax Images";

/** The output area levels `area` takes; a `WIDTHxHEIGHT` size is passed as `size` instead. */
const AREAS = new Set(["1K", "2K", "4K"]);

/** The reference image types the edits endpoint accepts. */
const REFERENCE_MIME_TYPES = new Set([
	"image/jpeg",
	"image/jpg",
	"image/png",
	"image/webp",
	"image/heic",
	"image/heif",
]);

const MAX_REFERENCES = 16;
const MAX_PROMPT_CHARS = 32000;

/**
 * The server waits up to 600 s for one request and still finishes (and charges for) a generation whose client went
 * away, so the client waits a little longer than the server does.
 */
const DEFAULT_TIMEOUT_MS = 610_000;

/** MiniMax H3 Image's images for `context` (text blocks, and image blocks as references when the model takes them). */
export async function generateImages(
	model: ImageModel<string>,
	context: ImagesContext,
	options?: ImagesOptions,
): Promise<AssistantImages> {
	const output: AssistantImages = {
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		stopReason: "stop",
		timestamp: Date.now(),
	};
	try {
		if (model.api !== "minimax-images") throw new Error(`Unsupported image API: ${model.api}`);
		const { prompt, references } = readInput(model, context);
		const url = `${imagesRoot(model.baseUrl)}/${references.length > 0 ? "images/edits" : "images/generations"}`;
		const params = {
			model: model.id,
			prompt,
			n: 1,
			// Inline base64 rather than a URL the provider keeps only for a while.
			response_format: "b64_json",
			output_format: "jpeg",
			...sizeParams(options),
			...(references.length > 0
				? { images: references.map(({ mimeType, data }) => ({ image_url: `data:${mimeType};base64,${data}` })) }
				: {}),
		};
		return parseResponse(await post(url, params, model, options), model, output);
	} catch (error) {
		output.output = [];
		output.stopReason = options?.signal?.aborted ? "aborted" : "error";
		output.errorMessage = describeError(error);
		return output;
	}
}

/** The prompt (the text blocks joined) and the reference images (the image blocks) of a call. */
function readInput(
	model: ImageModel<string>,
	context: ImagesContext,
): { readonly prompt: string; readonly references: readonly { readonly mimeType: string; readonly data: string }[] } {
	const texts: string[] = [];
	const references: { readonly mimeType: string; readonly data: string }[] = [];
	for (const item of context.input) {
		if (item.type === "text") texts.push(sanitizeSurrogates(item.text));
		else if (item.type === "image") references.push(item);
	}
	const prompt = texts.join("\n\n").trim();
	if (!prompt) throw new Error("Image generation request requires a text prompt");
	if (prompt.length > MAX_PROMPT_CHARS) {
		throw new Error(`MiniMax H3 Image takes a prompt of at most ${MAX_PROMPT_CHARS} characters (${prompt.length})`);
	}
	if (references.length === 0) return { prompt, references };
	if (!model.input.includes("image")) throw new Error(`${LABEL} model ${model.id} does not support image input`);
	if (references.length > MAX_REFERENCES) {
		throw new Error(`MiniMax H3 Image takes at most ${MAX_REFERENCES} reference images (${references.length})`);
	}
	for (const { mimeType } of references) {
		if (!REFERENCE_MIME_TYPES.has(mimeType.toLowerCase())) {
			throw new Error(`MiniMax H3 Image takes reference images as JPEG, PNG, WebP, HEIC or HEIF (got ${mimeType})`);
		}
	}
	return { prompt, references };
}

/**
 * The API root of `baseUrl`: the image endpoints live under `/v1`. A connection configured with MiniMax's chat
 * address (`…/anthropic`) leads to the same root, so it works without a separate image address.
 */
function imagesRoot(baseUrl: string): string {
	const root = baseUrl.replace(/\/+$/u, "").replace(/\/anthropic$/u, "");
	return root.endsWith("/v1") ? root : `${root}/v1`;
}

/**
 * `size` and `aspectRatio` as the request's fields. `WIDTHxHEIGHT` goes as `size`, which takes neither of the others;
 * `1K`, `2K` and `4K` go as `area` (the provider's default is 4K), beside `aspect_ratio` when one is asked for.
 */
function sizeParams(options: ImagesOptions | undefined): { size?: string; area?: string; aspect_ratio?: string } {
	const params: { size?: string; area?: string; aspect_ratio?: string } = {};
	const size = options?.size?.trim();
	if (size !== undefined && size !== "") {
		if (/^\d+x\d+$/u.test(size)) return { size };
		const area = size.toUpperCase();
		if (!AREAS.has(area)) {
			throw new Error(`MiniMax H3 Image takes a size of 1K, 2K, 4K or WIDTHxHEIGHT (got "${size}")`);
		}
		params.area = area;
	}
	if (options?.aspectRatio) params.aspect_ratio = options.aspectRatio;
	return params;
}

/** A failed HTTP answer: its status and body, as `describeError` reads them. */
class HttpError extends Error {
	readonly status: number;
	readonly body: string;

	constructor(status: number, body: string) {
		super(`${LABEL} returned ${status}`);
		this.status = status;
		this.body = body;
	}
}

/**
 * One JSON request with bearer auth, sent once: the call is not idempotent, and a retry would generate and charge
 * for the images again. Answers the parsed body; throws on an HTTP error.
 */
async function post(
	url: string,
	params: unknown,
	model: ImageModel<string>,
	options: ImagesOptions | undefined,
): Promise<unknown> {
	const apiKey = options?.apiKey;
	if (!apiKey) throw new Error(`No API key for provider: ${model.provider}`);
	const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const timeout = AbortSignal.timeout(timeoutMs);
	const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
	const headers = new Map([
		["authorization", `Bearer ${apiKey}`],
		["content-type", "application/json"],
	]);
	// The model's headers over the auth ones, the call's over both; a name replaces one of any case.
	for (const source of [model.headers, options?.headers]) {
		for (const [name, value] of Object.entries(source ?? {})) {
			if (typeof value !== "string") continue;
			for (const existing of headers.keys())
				if (existing.toLowerCase() === name.toLowerCase()) headers.delete(existing);
			headers.set(name, value);
		}
	}
	let response: Response;
	try {
		response = await (options?.fetch ?? globalThis.fetch)(url, {
			method: "POST",
			headers: Object.fromEntries(headers),
			body: JSON.stringify(params),
			signal,
		});
	} catch (error) {
		if (options?.signal?.aborted) throw error;
		if (timeout.aborted) throw new Error(`Request timed out after ${timeoutMs}ms`);
		throw error;
	}
	const body = await response.text();
	if (!response.ok) throw new HttpError(response.status, body);
	try {
		return JSON.parse(body);
	} catch {
		throw new Error(`${LABEL} returned a body that is no JSON`);
	}
}

/** `body` as the result: the images it holds, a text block for each image that failed, and the usage it reports. */
function parseResponse(body: unknown, model: ImageModel<string>, output: AssistantImages): AssistantImages {
	if (!isRecord(body)) return fail(output, `${LABEL} returned an unexpected response`);
	const usage = parseUsage(body.usage, model);
	if (usage) output.usage = usage;
	if (typeof body.request_id === "string" && body.request_id) output.responseId = body.request_id;
	const declared = mimeTypeOf(body.output_format);
	const images: { type: "image"; mimeType: string; data: string }[] = [];
	const failures: string[] = [];
	const items = Array.isArray(body.data) ? body.data : [];
	items.forEach((item: unknown, index: number) => {
		if (!isRecord(item)) {
			failures.push(`image ${index + 1}: unexpected entry`);
			return;
		}
		if (isRecord(item.error)) {
			failures.push(`image ${index + 1}: ${itemError(item.error)}`);
			return;
		}
		const data = imageData(item.b64_json);
		if (data === undefined) {
			failures.push(`image ${index + 1}: no image data`);
			return;
		}
		images.push({ type: "image", mimeType: sniffMimeType(data) ?? declared, data });
	});
	if (images.length === 0) {
		return fail(
			output,
			failures.length > 0
				? `MiniMax H3 Image generated no image: ${failures.join("; ")}`
				: `${LABEL} returned no images`,
		);
	}
	output.output = [...images, ...failures.map((text) => ({ type: "text" as const, text: `${LABEL}: ${text}` }))];
	return output;
}

/** `output` as a failed result with `message`. */
function fail(output: AssistantImages, message: string): AssistantImages {
	output.stopReason = "error";
	output.errorMessage = message;
	return output;
}

/** An image's base64 data, without a `data:…;base64,` prefix should the provider send one. */
function imageData(value: unknown): string | undefined {
	if (typeof value !== "string" || value.length === 0) return undefined;
	const prefixed = value.match(/^data:[^;]+;base64,(.+)$/u);
	return (prefixed?.[1] ?? value).trim();
}

/** The media type of an `output_format` (`jpeg`, `png` or `webp`). */
function mimeTypeOf(outputFormat: unknown): string {
	return typeof outputFormat === "string" && /^(jpeg|png|webp)$/u.test(outputFormat)
		? `image/${outputFormat}`
		: "image/jpeg";
}

/** The media type `base64` data starts with, or `undefined` when its first bytes are none of the image formats. */
function sniffMimeType(base64: string): string | undefined {
	let head: string;
	try {
		head = atob(base64.slice(0, 24));
	} catch {
		return undefined;
	}
	if (head.startsWith("\u00ff\u00d8\u00ff")) return "image/jpeg";
	if (head.startsWith("\u0089PNG")) return "image/png";
	if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
	return undefined;
}

/** A failed image's reason: its message, with its code. */
function itemError(error: Record<string, unknown>): string {
	const message =
		typeof error.message === "string" && error.message.trim().length > 0 ? error.message.trim() : "failed";
	const code = typeof error.code === "string" || typeof error.code === "number" ? String(error.code).trim() : "";
	return code.length > 0 && !message.includes(code) ? `${message} (${code})` : message;
}

/**
 * The call's token usage as pi's usage, costed from the model: input tokens (text and reference images) and output
 * tokens (the generated images).
 */
function parseUsage(value: unknown, model: ImageModel<string>): Usage | undefined {
	if (!isRecord(value)) return undefined;
	const input = finiteNonNegative(value.input_tokens);
	const outputTokens = finiteNonNegative(value.output_tokens);
	const details = isRecord(value.output_tokens_details) ? value.output_tokens_details : undefined;
	const imageOutput = details?.image_tokens;
	const usage: Usage = {
		input,
		output: outputTokens,
		cacheRead: 0,
		cacheWrite: 0,
		// Undefined, not 0, when the provider omits the split: 0 would claim no image tokens.
		...(typeof imageOutput === "number" && Number.isFinite(imageOutput) && imageOutput >= 0 ? { imageOutput } : {}),
		totalTokens: Math.max(input + outputTokens, finiteNonNegative(value.total_tokens)),
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	// pi-ai's way for image models: image tokens at `imageOutput`, the rest of the output at `output`.
	const rates = model.cost;
	const imageRate = rates.imageOutput;
	const imageTokens = imageRate === undefined ? 0 : Math.min(usage.output, usage.imageOutput ?? usage.output);
	usage.cost.input = (rates.input / 1e6) * usage.input;
	usage.cost.output = (rates.output * (usage.output - imageTokens) + (imageRate ?? 0) * imageTokens) / 1e6;
	usage.cost.total = usage.cost.input + usage.cost.output;
	usage.cost.totalFromProvider = false;
	return usage;
}

function finiteNonNegative(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A failed call's message: the provider's own (`error.message`, with its code) when it sent one. */
function describeError(error: unknown): string {
	const status = error instanceof HttpError ? error.status : undefined;
	const body = error instanceof HttpError && error.body.trim().length > 0 ? error.body.trim() : undefined;
	let provider: string | undefined;
	try {
		const parsed = body === undefined ? undefined : JSON.parse(body);
		const message = isRecord(parsed) && isRecord(parsed.error) ? parsed.error.message : undefined;
		if (typeof message === "string" && message.trim().length > 0) provider = message.trim();
	} catch {
		// Not the provider's JSON envelope: the status and the body as they are.
	}
	if (provider !== undefined) return `${LABEL} returned ${status ?? "an error"}: ${provider}`;
	if (status !== undefined)
		return body === undefined ? `${LABEL} returned ${status}` : `${LABEL} returned ${status}: ${body}`;
	return error instanceof Error ? error.message : String(error);
}

/** Removes unpaired Unicode surrogate characters, which JSON serialization can fail on. */
function sanitizeSurrogates(text: string): string {
	return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu, "");
}
