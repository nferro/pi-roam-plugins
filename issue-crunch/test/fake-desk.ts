// A Pi whose sessions do nothing by themselves: a test says how each one stands and reports for it.
import type { Ctx, PersonId, PiRoamPrincipal, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { Desk, NewSession, Whereabouts } from "../desk.ts";
import type { Offers } from "../models.ts";
import type { Standing } from "../steps.ts";

export type FakeSession = Omit<NewSession, "name"> & {
	name: string;
	readonly session: SessionId;
	readonly told: { readonly id: string; readonly text: string }[];
	/** Its own instructions, by name. */
	readonly rules: Map<string, string>;
	standing: Standing;
	armed: boolean;
	stopped: boolean;
	archived: boolean;
};

/** Models `models` as one provider offers them. */
export function offering(provider: string, ...models: string[]): ProviderRows {
	const info = (model: string) => ({ model: ids.model(model), name: model }) as ProviderRows["models"][number];
	return { provider: provider as ProviderId, name: provider, providerName: provider, models: models.map(info) };
}

export class FakeDesk implements Desk {
	readonly sessions: FakeSession[] = [];
	project: WorkspaceId | null = ids.workspace("project");
	editor = true;
	rows: ProviderRows[] = [offering("acme", "MiniMax-M4", "claude-sonnet-5-6", "claude-opus-5-6")];
	preset: ModelChoice | null = null;
	/** Runs before a session is told something. */
	beforeTell: () => Promise<void> = async () => {};

	async projectOf() {
		return this.project;
	}
	async homeOf() {
		return ids.workspace("home");
	}
	async nameOf() {
		return "Another board";
	}
	async mayStart() {
		return this.editor;
	}
	/** The people who may not merge any more. */
	readonly barred = new Set<PersonId>();
	/** Runs before it is said whether someone may merge. */
	beforeMayMerge: () => Promise<void> = async () => {};
	async mayMerge(person: PersonId) {
		await this.beforeMayMerge();
		return !this.barred.has(person);
	}
	async offers(): Promise<Offers> {
		return { rows: this.rows, preset: this.preset };
	}
	/** Pi's word for a failed run. */
	reason = "model_error";
	/** Runs before a session is made. */
	beforeOpen: () => Promise<void> = async () => {};
	/** Runs once a session is made, before anyone knows which. */
	afterOpen: () => Promise<void> = async () => {};
	async open(asked: NewSession) {
		await this.beforeOpen();
		const made = asked.once === true ? this.sessions.find((one) => one.name === asked.name) : undefined;
		if (made !== undefined) return made.session;
		const session = ids.session(`session-${this.sessions.length + 1}`);
		const fresh = { standing: "busy", armed: true, stopped: false, archived: false } as const;
		this.sessions.push({ ...asked, ...fresh, told: [], rules: new Map(), session });
		await this.afterOpen();
		return session;
	}
	/** Runs before each further step of making a coordinator, called as its method. */
	beforeStep: (step: "disarm" | "instruct" | "tell" | "rename") => Promise<void> = async () => {};
	async rename(session: SessionId, name: string) {
		await this.beforeStep("rename");
		this.of(session).name = name;
	}
	async disarm(session: SessionId) {
		await this.beforeStep("disarm");
		this.of(session).armed = false;
	}
	async instruct(session: SessionId, name: string, text: string) {
		await this.beforeStep("instruct");
		const { rules } = this.of(session);
		if (!rules.has(name)) rules.set(name, text);
	}
	async tell(session: SessionId, text: string, id: string) {
		await this.beforeStep("tell");
		await this.beforeTell();
		const { told } = this.of(session);
		if (!told.some((one) => one.id === id)) told.push({ id, text });
	}
	async standing(session: SessionId) {
		return this.of(session).standing;
	}
	/** How a session's row says that it stands, which may be a moment behind its worker. */
	rowOf = (session: SessionId): Standing => this.of(session).standing;
	async busy(session: SessionId) {
		return this.rowOf(session) === "busy";
	}
	/** Runs before it is said whether a session works. */
	beforeAtWork: () => Promise<void> = async () => {};
	async atWork(session: SessionId) {
		await this.beforeAtWork();
		return this.of(session).standing === "busy";
	}
	async failure() {
		return this.reason;
	}
	async stop(session: SessionId) {
		this.of(session).stopped = true;
		this.of(session).standing = "stopped";
	}
	async archive(session: SessionId) {
		this.of(session).archived = true;
	}
	/** The sessions a person removed for good. */
	readonly removed = new Set<SessionId>();
	async whereIs(session: SessionId): Promise<Whereabouts> {
		if (this.removed.has(session)) return "gone";
		return this.of(session).archived ? "archived" : "there";
	}
	async bringBack(session: SessionId, _ctx: Ctx<PiRoamPrincipal>) {
		if (this.editor) this.of(session).archived = false;
	}
	/** Whether the project has no other board. */
	only = true;
	async isOnlyBoard() {
		return this.only;
	}
	of(session: SessionId): FakeSession {
		return this.sessions.find((one) => one.session === session)!;
	}
}
