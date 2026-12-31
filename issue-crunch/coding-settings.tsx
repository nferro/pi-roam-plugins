// The Settings part that says where a board's agents build issues. It is saved as a whole: a machine with another machine's
// folders would be no place to work. A repository with a recipe has it filled in, for a person to read and save. The server
// checks who saves it, as its script runs on that machine.
import { Button, Field, Form, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, RowHeading, RowNote, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import styles from "./board.module.css";
import type { SettingsProps } from "./board-settings.tsx";
import { AT_ONCE_MAX, type Workplace } from "./contract.ts";
import { messages } from "./messages.ts";
import { Pick } from "./pick.tsx";
import { type Recipe, recipeFor } from "./recipes.ts";

/** What the form holds before anyone saved one. `machine`: none chosen. */
type Draft = Omit<Workplace, "machine"> & { readonly machine: Workplace["machine"] | undefined };

const EMPTY: Draft = {
	machine: undefined,
	repository: "",
	worktrees: "",
	atOnce: 1,
	setup: "",
	checks: "",
	notes: "",
	model: null,
};

/** How many agents may work at once, as the dropdown's values. */
const AT_ONCE = Array.from({ length: AT_ONCE_MAX }, (_, at) => String(at + 1));

export function CodingSettings({ workspace, held, readOnly }: SettingsProps) {
	const code = readOnly ? undefined : held.can.code;
	const { repo, workplace } = held.data;
	// What this person changed and didn't save; until then the form follows the board.
	const [edits, setEdits] = useState<Partial<Draft>>();
	const [saved, setSaved] = useState(false);
	const action = useAction(held);
	const { t } = useMessages(messages);
	const machines = useMachines(workspace);
	const recipe = code === undefined ? undefined : recipeFor(repo);
	const readyMade = recipe === undefined ? undefined : draftOf(recipe, machines);
	const draft: Draft = { ...EMPTY, ...(workplace ?? readyMade), ...edits };
	const { machine } = draft;
	const set =
		code === undefined
			? undefined
			: (more: Partial<Draft>) => {
					setSaved(false);
					setEdits((before) => ({ ...before, ...more }));
				};
	const save = async () => {
		if (code === undefined || machine === undefined) return;
		const answer = await action.run((ctx) => code.setWorkplace({ ...draft, machine }, ctx));
		if (answer.kind !== "done") return;
		setEdits(undefined);
		setSaved(true);
	};
	const text = { set, draft };
	const complete = machine !== undefined && [draft.repository, draft.worktrees].every((path) => /^\/./.test(path));
	return (
		<section data-coding-settings>
			<RowHeading>{t("workplace")}</RowHeading>
			<RowNote>
				{repo === ""
					? t("workplaceRepo")
					: code === undefined && workplace === null
						? t("workplaceNone")
						: t("workplaceNote")}
			</RowNote>
			{readyMade !== undefined && workplace === null && (
				<div className={styles.frozen} data-recipe="filled">
					<p>{t("recipeFilled", repo)}</p>
				</div>
			)}
			{readyMade !== undefined && set !== undefined && workplace !== null && !isSame(readyMade, draft) && (
				<div className={styles.frozen} data-recipe="other">
					<p className={styles.fill}>{t("recipeOther", repo)}</p>
					<Button hierarchy="secondary" onClick={() => set(readyMade)}>
						{t("recipeUse")}
					</Button>
				</div>
			)}
			{repo !== "" && (code !== undefined || workplace !== null) && (
				<Form className={styles.place} onFormSubmit={() => void save()}>
					<Stack align="stretch" gap="medium">
						<MachinePick machines={machines} value={machine} onPick={set && ((next) => set({ machine: next }))} />
						<TextField {...text} name="repository" hint={t("place_repositoryHint")} />
						<TextField {...text} name="worktrees" hint={t("place_worktreesHint")} />
						<Pick
							name="atOnce"
							label={t("place_atOnce")}
							items={AT_ONCE.map((value) => ({ value, label: value }))}
							value={String(draft.atOnce)}
							onPick={set && ((next) => set({ atOnce: Number(next) }))}
						/>
						<TextField {...text} name="setup" hint={t("place_setupHint")} max={20_000} />
						<TextField {...text} name="checks" hint={t("place_checksHint")} max={4_000} />
						<TextField {...text} name="notes" max={4_000} />
						<CodingModel workspace={workspace} value={draft.model} onPick={set && ((model) => set({ model }))} />
						<ErrorLine text={action.error} />
						{code !== undefined && (
							<div>
								<Button
									type="submit"
									pending={action.pending}
									disabled={!complete || (saved && edits === undefined)}
								>
									{t(saved && edits === undefined ? "place_saved" : "place_save")}
								</Button>
							</div>
						)}
					</Stack>
				</Form>
			)}
		</section>
	);
}

type OnPick<T> = ((value: T) => void) | undefined;

/** What `recipe` puts in the form: its machine by name, if this person may use one called that here. */
function draftOf({ machine: name, ...recipe }: Recipe, machines: Machines): Draft {
	const rows = machines.kind === "ready" ? machines.rows : [];
	return { ...recipe, machine: rows.find((row) => row.access === "use" && row.name === name)?.machine };
}

/** Whether two drafts say the same; the model is a person's own choice, and a machine that isn't here says nothing. */
function isSame(recipe: Draft, draft: Draft): boolean {
	const names = ["repository", "worktrees", "atOnce", "setup", "checks", "notes"] as const;
	return (
		(recipe.machine === undefined || recipe.machine === draft.machine) &&
		names.every((name) => recipe[name] === draft[name])
	);
}

type Machines = ReturnType<typeof useMachines>;

/** The machines of the place that this person may use, and the one chosen, even if it is none of them any more. */
function MachinePick({
	machines,
	value,
	onPick,
}: {
	readonly machines: Machines;
	readonly value: Workplace["machine"] | undefined;
	readonly onPick: OnPick<Workplace["machine"]>;
}) {
	const { t } = useMessages(messages);
	const rows = machines.kind === "ready" ? machines.rows : [];
	const items = rows
		.filter(({ machine, access }) => access === "use" || machine === value)
		.map(({ machine, name }) => ({ value: machine, label: name }));
	const failure =
		machines.kind === "failed" ? machines.error : machines.kind === "unavailable" ? machines.why : undefined;
	return (
		<>
			<Pick
				name="machine"
				label={t("place_machine")}
				placeholder={t("place_machinePick")}
				items={items}
				value={value}
				onPick={onPick}
			/>
			<ErrorLine text={failure} />
		</>
	);
}

/** One of the texts: a path on one line, or with `max` a longer one. */
function TextField({
	name,
	hint,
	max,
	draft,
	set,
}: {
	readonly name: "repository" | "worktrees" | "setup" | "checks" | "notes";
	readonly hint?: string;
	readonly max?: number;
	readonly draft: Draft;
	readonly set: OnPick<Partial<Draft>>;
}) {
	const { t } = useMessages(messages);
	const shared = {
		value: draft[name],
		readOnly: set === undefined,
		spellCheck: false,
		autoCapitalize: "none",
		// What is read by a program, and what by an agent.
		className: name === "checks" || name === "notes" ? undefined : styles.typed,
		onValueChange: (value: string) => set?.({ [name]: value }),
	} as const;
	return (
		<Field.Root name={name}>
			<Field.Label>{t(`place_${name}`)}</Field.Label>
			{max === undefined ? (
				<Input autoComplete="off" {...shared} />
			) : (
				<TextArea rows={4} maxLength={max} {...shared} />
			)}
			{hint !== undefined && <Field.Description>{hint}</Field.Description>}
		</Field.Root>
	);
}

function CodingModel({
	workspace,
	value,
	onPick,
}: {
	readonly workspace: WorkspaceId;
	readonly value: Workplace["model"];
	readonly onPick: OnPick<Workplace["model"]>;
}) {
	const models = useSessionModels(workspace, "new");
	const { t } = useMessages(messages);
	const failure = models.kind === "failed" ? models.error : models.kind === "unavailable" ? models.why : undefined;
	return (
		<Stack align="stretch" gap="xSmall">
			<Field.Root name="model">
				<Field.Label>{t("place_model")}</Field.Label>
				<Field.Description>{t("place_modelHint")}</Field.Description>
			</Field.Root>
			<ModelPicker
				models={models.kind === "ready" ? models.rows : undefined}
				value={value}
				{...(onPick === undefined ? {} : { onChange: onPick, onNone: () => onPick(null) })}
			/>
			<ErrorLine text={failure} />
		</Stack>
	);
}
