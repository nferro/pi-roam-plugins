// A store file that one version of the plugin writes and another opens, as after an update.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	type Facet,
	type Host,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { issueCrunchPlugin } from "../plugin.ts";

export type StoreFile = {
	/** Runs `work` on a host over the file, with `facet` as the plugin; any failure of the host's fails the test. */
	on(facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>): Promise<void>;
	remove(): Promise<void>;
};

export async function storeFile(): Promise<StoreFile> {
	const folder = await mkdtemp(join(tmpdir(), "issue-crunch-store-"));
	return {
		on: async (facet, work) => {
			const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(join(folder, "store.db"))), context);
			const host = createHost<PiRoamPrincipal>({
				address: Server(),
				principal: { kind: "server" },
				principalKey: callerKey,
				store,
				onError: (error) => assert.fail(error.kind),
			});
			try {
				await host.load([{ name: issueCrunchPlugin.name, facet }], context);
				await work(host);
			} finally {
				await host.close(context);
				await store.close(context);
			}
		},
		remove: () => rm(folder, { recursive: true, force: true }),
	};
}
