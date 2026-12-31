// Stands in for the `gh` program (`pi.test.ts` puts it first on the PATH): answers from a fixed repository, and appends the
// arguments of every write to the file `GH_LOG` names, exactly as they came. The file beside it, `.pulls`, may hold the
// branch and the commit of a pull request 11 for issue 4, once a test opened that.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { commitOf, FakeRepository, pullNode } from "./fake-github.ts";

const args = process.argv.slice(2);
const log = process.env.GH_LOG!;
const written: string[][] = existsSync(log)
	? readFileSync(log, "utf8")
			.trimEnd()
			.split("\n")
			.map((line) => JSON.parse(line))
	: [];

/** The fields of `call`, by name. */
function fieldsOf(call: readonly string[]): Record<string, string> {
	const fields = call.filter((_, at) => ["-f", "-F"].includes(call[at - 1] ?? ""));
	return Object.fromEntries(fields.map((one) => [one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]));
}

const repository = new FakeRepository([
	{ number: 1 },
	{ number: 2 },
	{ number: 3 },
	{ number: 4, labels: ["ready-for-agent"] },
	{ number: 5, labels: ["ready-for-agent"] },
]);
const opened = `${log}.pulls`;
const [head = "", commit = commitOf(11)] = existsSync(opened) ? readFileSync(opened, "utf8").split("\n") : [];
repository.pulls = [
	pullNode(10),
	...(head === "" ? [] : [pullNode(11, { head, commit, body: "Fixes #4\n\n## Evidence\n\nIt failed before." })]),
];
const ask = (call: readonly string[]) => {
	const { query = "", ...variables } = fieldsOf(call);
	return repository.github(query, variables, BACKGROUND_CONTEXT);
};
for (const call of written) await ask(call);
if (fieldsOf(args).query?.startsWith("mutation") === true) appendFileSync(log, `${JSON.stringify(args)}\n`);
process.stdout.write(JSON.stringify({ data: await ask(args) }));
