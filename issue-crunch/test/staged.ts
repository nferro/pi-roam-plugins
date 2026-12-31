// Runs the test files given (Node's own test flags before them) in a copy of the plugin beside a link to its
// `node_modules`. A test server builds the plugin as a Pi does, and refuses the contracts of Pi Roam's own plugins
// (`/v1/sessions`, …) while the Pi Roam it runs lies inside the plugin's folder, as an `npm install` here puts it. In a
// real Pi it never does. The tests' own temporary folders go in the same folder (`TMPDIR`), so all of it is removed at the end,
// also after a test that failed or a run that was stopped in the middle.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, globSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const plugin = fileURLToPath(new URL("../", import.meta.url));
const folder = mkdtempSync(join(realpathSync(tmpdir()), "issue-crunch-tests-"));
// The plugin's own folder name: Pi names a plugin's code by it.
const copy = join(folder, "issue-crunch");
const temporary = join(folder, "tmp");
try {
	mkdirSync(temporary);
	cpSync(plugin, copy, { recursive: true, filter: (path) => basename(path) !== "node_modules" });
	symlinkSync(join(plugin, "node_modules"), join(copy, "node_modules"), "dir");
	const given = process.argv.slice(2);
	const flags = given.filter((one) => one.startsWith("--"));
	const files = given.filter((one) => !one.startsWith("--")).flatMap((pattern) => globSync(pattern, { cwd: copy }));
	const node = [
		"--disable-warning=ExperimentalWarning",
		"--import",
		"@earendil-works/pi-roam/v1/testing/register",
		"--test",
		"--test-timeout=120000",
	];
	const env = { ...process.env, TMPDIR: temporary };
	const run = spawn(process.execPath, [...node, ...flags, ...files.sort()], { cwd: copy, stdio: "inherit", env });
	// Whoever stops this stops the tests, and the folder still goes.
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => run.kill(signal));
	const [code] = await once(run, "exit");
	process.exitCode = code ?? 1;
} finally {
	// A test that failed may have left a folder closed.
	spawnSync("chmod", ["-R", "u+rwX", temporary], { stdio: "ignore" });
	// A process that is still ending may write there for a moment.
	rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
