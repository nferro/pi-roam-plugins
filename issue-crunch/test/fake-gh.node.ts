// The page tests' GitHub: from here on this process's `gh` is `gh.ts`, so no test asks the real one.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Puts the stand-in first on the PATH; answers the file its writes go to. */
export async function fakeGh(): Promise<string> {
	const folder = mkdtempSync(join(tmpdir(), "issue-crunch-gh-"));
	process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
	const plugin = fileURLToPath(new URL("../", import.meta.url));
	const register = "@earendil-works/pi-roam/v1/testing/register";
	const run = `exec '${process.execPath}' --disable-warning=ExperimentalWarning --import ${register} test/gh.ts "$@"`;
	writeFileSync(join(folder, "gh"), `#!/bin/sh\ncd '${plugin}' && ${run}\n`);
	chmodSync(join(folder, "gh"), 0o755);
	process.env.PATH = `${folder}:${process.env.PATH}`;
	process.env.GH_LOG = join(folder, "gh.log");
	return process.env.GH_LOG;
}
