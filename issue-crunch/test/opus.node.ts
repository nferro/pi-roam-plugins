// A model provider that offers Claude Opus 5.6 by name and answers from a script: the testing kit's own, copied and changed in a
// few places, as that has no models but its own. It answers the first script to a request that has tools and no result yet, "Done." to
// any other, and appends each request, as the model gets it, to a file.
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT, type ThingKind, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type PagePerson, TEST_MODEL_PROVIDER, type TestServer } from "@earendil-works/pi-roam/v1/testing";

export type Opus = {
	/** The plugin's folder. */
	readonly root: string;
	/** Makes a provider in `workspace` by `by`, which answers with `script`. */
	make(server: Pick<TestServer, "host">, workspace: WorkspaceId, by: PagePerson, script: string): Promise<void>;
	/** What its models were asked so far, each request's messages as JSON: the harness puts its prompt and tools there too. */
	requests(): string[];
};

export function opusProvider(): Opus {
	const folder = mkdtempSync(join(tmpdir(), "issue-crunch-opus-"));
	process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
	const root = join(folder, "provider");
	const log = join(folder, "requests.log");
	writeFileSync(log, "");
	cpSync(TEST_MODEL_PROVIDER, root, { recursive: true });
	symlinkSync(fileURLToPath(new URL("../node_modules", import.meta.url)), join(folder, "node_modules"), "dir");
	change(join(root, "contract.ts"), '["faux-1", "faux-thinking"].map((id)', '["claude-opus-5-6"].map((id)');
	change(join(root, "contract.ts"), 'reasoning: id === "faux-thinking"', "reasoning: true");
	// Its own name is for what ships with Pi.
	for (const file of ["contract.ts", "plugin.json"])
		change(join(root, file), '"pi.test-model-provider"', '"ferro.opus"');
	change(join(root, "plugin.json"), '"ferro.opus"', '"ferro.opus", "version": "1.0.0"');
	const worker = join(root, "worker.ts");
	change(
		worker,
		'const answered = context.messages.filter(({ role }) => role === "assistant").length;',
		`appendFileSync(${JSON.stringify(log)}, JSON.stringify(context.messages) + "\\n");
			// The harness tells of its tools in a message of its own; a request to sum up has none.
			const hasTools = context.messages.some((one) => "toolsAdded" in one);
			const isNew = hasTools && !context.messages.some(({ role }) => role === "assistant");`,
	);
	change(
		worker,
		'answerOf(script[Math.min(answered, script.length - 1)] ?? "ok")',
		'answerOf(isNew ? script[0] : "Done.")',
	);
	writeFileSync(worker, `import { appendFileSync } from "node:fs";\n${readFileSync(worker, "utf8")}`);
	const requests = () =>
		readFileSync(log, "utf8")
			.split("\n")
			.filter((line) => line !== "");
	const make: Opus["make"] = async (server, workspace, by, script) => {
		const { FauxModelProvider } = (await import(join(root, "contract.ts"))) as { FauxModelProvider: ThingKind };
		await server.host.root(async (ctx) => {
			const input = { script: [script] };
			const made = { workspace, name: "Opus", input, by: { kind: "person", person: by.person } } as const;
			await makeThing(await ctx.get(Things, {}), FauxModelProvider, made as never, ctx);
		}, BACKGROUND_CONTEXT);
	};
	return { root, make, requests };
}

function change(file: string, from: string, to: string): void {
	const text = readFileSync(file, "utf8");
	if (!text.includes(from)) throw new Error(`the testing kit's ${file} has changed: ${from}`);
	writeFileSync(
		file,
		text.replace(from, () => to),
	);
}
