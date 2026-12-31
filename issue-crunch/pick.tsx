// A dropdown with its label, for a form: the forms of this plugin choose a verdict, a machine and a number through it.
import { Dropdown, Field } from "@earendil-works/elanor-react";
import { usePopup } from "@earendil-works/pi-roam/v1/web";

export function Pick<T extends string>({
	name,
	label,
	placeholder,
	items,
	value,
	onPick,
	autoFocus = false,
}: {
	readonly name: string;
	readonly label: string;
	readonly placeholder?: string;
	readonly items: readonly { readonly value: T; readonly label: string }[];
	readonly value: T | undefined;
	/** Without it the choice only shows. */
	readonly onPick?: ((value: T) => void) | undefined;
	readonly autoFocus?: boolean;
}) {
	const popup = usePopup();
	return (
		<Field.Root name={name}>
			<Dropdown.Root<T>
				items={[...items]}
				open={popup.open}
				onOpenChange={popup.onOpenChange}
				value={value ?? null}
				disabled={onPick === undefined}
				onValueChange={(next) => next !== null && onPick?.(next)}
			>
				<Dropdown.Label>{label}</Dropdown.Label>
				<Dropdown.Trigger autoFocus={autoFocus}>
					<Dropdown.Value placeholder={placeholder} />
					<Dropdown.Icon />
				</Dropdown.Trigger>
				<Dropdown.Portal>
					<Dropdown.Positioner>
						<Dropdown.Popup>
							<Dropdown.List>
								{items.map((item) => (
									<Dropdown.Item key={item.value} value={item.value}>
										<Dropdown.ItemText>{item.label}</Dropdown.ItemText>
										<Dropdown.ItemIndicator />
									</Dropdown.Item>
								))}
							</Dropdown.List>
						</Dropdown.Popup>
					</Dropdown.Positioner>
				</Dropdown.Portal>
			</Dropdown.Root>
		</Field.Root>
	);
}
