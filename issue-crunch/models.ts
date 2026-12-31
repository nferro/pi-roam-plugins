// Which model judges: the board's own choice, else the first of a short list that sessions in the project are offered,
// else the project's default. A second look, and a second try after a failure, never go to the model that went before
// while there is another. Which model builds an issue or reviews a pull request: the board's choice or the first offered of a
// list, and never another. Which one the coordinator starts on: the first offered of a list. Pure.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { ReviewLook, ReviewModels, TriageModels } from "./contract.ts";

type Wanted = Pick<ModelChoice, "thinking"> & { readonly model: ModelId };

const wanted = (model: string, thinking: ModelChoice["thinking"]): Wanted => ({
	// A model's id as its provider lists it, written here: this is where it is made.
	model: model as ModelId,
	thinking,
});

const TRIAGE = [
	wanted("MiniMax-M4", "high"),
	wanted("claude-sonnet-5-6", "medium"),
	wanted("claude-haiku-5-5", "medium"),
];
const SECOND_LOOK = [wanted("claude-sonnet-5-6", "medium"), wanted("claude-opus-5-6", "medium")];
const CODING = [wanted("claude-opus-5-6", "medium"), wanted("claude-sonnet-5-6", "medium")];
const COORDINATOR = [wanted("claude-opus-5-6", "medium"), wanted("claude-sonnet-5-6", "medium")];
const REVIEW = [wanted("claude-opus-5-6", "high")];
const RECHECK = [wanted("claude-sonnet-5-6", "medium")];

/** What a session in the project may run on: the providers' models, the nearest provider last, and the default. */
export type Offers = { readonly rows: readonly ProviderRows[]; readonly preset: ModelChoice | null };

/** The model triage takes; `null`: the project offers none. */
export function triageModel({ first }: TriageModels, offers: Offers): ModelChoice | null {
	return first ?? offered(TRIAGE, offers)[0] ?? presetOf(offers);
}

/**
 * The model that looks after `before` (a model's id, `""`: not known): the second look's, unless that is the same one;
 * then the next there is. With no other model at all, the same one looks again.
 */
export function otherModel({ first, second }: TriageModels, offers: Offers, before: string): ModelChoice | null {
	const choices = [second, ...offered(SECOND_LOOK, offers), first, ...offered(TRIAGE, offers), presetOf(offers)];
	const known = choices.filter((choice) => choice !== null);
	return known.find(({ model }) => model !== before) ?? known[0] ?? null;
}

/**
 * The model that builds an issue: `chosen`, or the first of a short list. `null`: it is not offered, or none of the list is,
 * and then nothing is built rather than left to a model nobody meant.
 */
export function codingModel(chosen: ModelChoice | null, offers: Offers): ModelChoice | null {
	return chosen === null ? (offered(CODING, offers)[0] ?? null) : stillOffered(chosen, offers);
}

/**
 * The model that reviews a pull request, or checks what became of its findings (`recheck`): the one chosen for that, or the
 * first of its list; a re-check falls back on the review's. `null`: that is not offered, and then nothing reviews.
 */
export function reviewModel(look: ReviewLook, chosen: ReviewModels, offers: Offers): ModelChoice | null {
	const own = chosen[look];
	if (own !== null) return stillOffered(own, offers);
	const [first] = offered(look === "review" ? REVIEW : RECHECK, offers);
	if (first !== undefined) return first;
	return look === "review" ? null : reviewModel("review", chosen, offers);
}

/** The model a board's coordinator starts on; `null`: none of its list is offered, and then there is none. */
export function coordinatorModel(offers: Offers): ModelChoice | null {
	return offered(COORDINATOR, offers)[0] ?? null;
}

function stillOffered(chosen: ModelChoice, { rows }: Offers): ModelChoice | null {
	const { provider, model } = chosen;
	const isOffered = rows.some((row) => row.provider === provider && row.models.some((info) => info.model === model));
	return isOffered ? chosen : null;
}

/** Those of `list` that are offered, each at its nearest provider. */
function offered(list: readonly Wanted[], { rows }: Offers): ModelChoice[] {
	return list.flatMap(({ model, thinking }) => {
		const row = rows.findLast(({ models }) => models.some((info) => info.model === model));
		return row === undefined ? [] : [{ provider: row.provider, model, thinking }];
	});
}

/** The project's default; with none set, what a new session shows then: the nearest provider's first model. */
function presetOf({ rows, preset }: Offers): ModelChoice | null {
	if (preset !== null) return preset;
	const row = rows.findLast(({ models }) => models.length > 0);
	const info = row?.models[0];
	return row === undefined || info === undefined
		? null
		: { provider: row.provider, model: info.model, thinking: "medium" };
}
