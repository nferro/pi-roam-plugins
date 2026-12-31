// The ready-made settings: each is one the server would take, its script is one that a shell reads, and GitHub's own case of a
// name doesn't matter.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { it } from "node:test";
import { worktreesLack } from "../branches.ts";
import { recipeFor } from "../recipes.ts";

it("has the example's settings, whole and within what the server takes", () => {
	const recipe = recipeFor("ACME/Example");
	assert.ok(recipe !== undefined);
	assert.equal(worktreesLack(recipe.repository, recipe.worktrees), undefined);
	assert.ok(recipe.setup.length <= 20_000 && recipe.checks.length <= 4_000 && recipe.notes.length <= 4_000);
	const read = spawnSync("sh", ["-n"], { input: recipe.setup, encoding: "utf8" });
	assert.equal(read.status, 0, read.stderr);
	assert.match(recipe.setup, /^npm ci$/m);
	assert.match(recipe.checks, /npm test$/m);
	assert.equal(recipeFor("acme/app"), undefined);
});
