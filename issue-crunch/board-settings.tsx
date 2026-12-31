// The board's Settings part: the freeze and triage's models, then the reviews' models, where coding agents work, and the coordinator.
import type { ThingSettingsProps } from "@earendil-works/pi-roam/v1/web";
import { CodingSettings } from "./coding-settings.tsx";
import type { BoardKind } from "./contract.ts";
import { CoordinatorSettings } from "./coordinator-view.tsx";
import { ReviewSettings } from "./review-settings.tsx";
import { TriageSettings } from "./triage-settings.tsx";

/** What the part reads. */
export const SETTINGS_READ = [
	"repo",
	"snapshot",
	"frozen",
	"triageModels",
	"reviewModels",
	"workplace",
	"coordinator",
] as const;

export type SettingsProps = ThingSettingsProps<typeof BoardKind, typeof SETTINGS_READ>;

export function BoardSettings(props: SettingsProps) {
	return (
		<>
			<TriageSettings {...props} />
			<ReviewSettings {...props} />
			<CodingSettings {...props} />
			<CoordinatorSettings {...props} />
		</>
	);
}
