// Ready-made settings for the coding agents of repositories we know: data in `recipes/`, one file each, that the Settings
// form starts from. They set nothing: a person reads and saves them, and the server checks that as any other save.
import type { Workplace } from "./contract.ts";
import example from "./recipes/example.json" with { type: "json" };

/** A workplace, but for the machine's name in place of its id, which only one Pi knows. The model is the default. */
export type Recipe = Omit<Workplace, "machine"> & { readonly machine: string };

/** A recipe as its file has it. The longer texts are lines, so that a change of one can be read. */
type RecipeFile = Omit<Recipe, "setup" | "checks" | "notes" | "model"> & {
	readonly repo: string;
	readonly setup: readonly string[];
	readonly checks: readonly string[];
	readonly notes: readonly string[];
};

const FILES: readonly RecipeFile[] = [example];

/** The recipe for `repo`, if there is one. GitHub ignores the case of a name. */
export function recipeFor(repo: string): Recipe | undefined {
	const file = FILES.find((one) => one.repo.toLowerCase() === repo.toLowerCase());
	if (file === undefined) return undefined;
	const { repo: _, setup, checks, notes, ...rest } = file;
	return { ...rest, setup: setup.join("\n"), checks: checks.join("\n"), notes: notes.join("\n"), model: null };
}
