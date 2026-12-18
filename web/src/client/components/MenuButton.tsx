import type { LucideIcon } from "lucide-react";
import Check from "lucide-react/icons/check";
import ChevronDown from "lucide-react/icons/chevron-down";
import type { ReactNode } from "react";
import { useDetailsMenu } from "../use-details-menu.ts";

// A button that opens a menu, on daisyUI's dropdown on a <details> element. Choosing an item, a press outside the
// menu or Escape closes it. A checkbox in a <label> toggles without closing it, so that several can be chosen.
export function MenuButton({
	label,
	accessibleName,
	icon,
	align = "end",
	size = "btn-sm",
	className = "",
	menuClassName = "w-48",
	children,
}: {
	label: string;
	// What the button is called to assistive technology, when its label alone says too little.
	accessibleName?: string;
	icon: ReactNode;
	// Which edge of the button the menu lines up with.
	align?: "start" | "end";
	size?: "btn-xs" | "btn-sm";
	className?: string;
	menuClassName?: string;
	// The menu's items, each an <li>.
	children: ReactNode;
}) {
	const { menuRef, close } = useDetailsMenu();
	return (
		<details
			ref={menuRef}
			className={`dropdown ${align === "start" ? "dropdown-start" : "dropdown-end"} ${className}`}
			onKeyDown={(event) => {
				if (event.key === "Escape") close();
			}}
		>
			{/* biome-ignore lint/a11y/useSemanticElements: A <summary> has no role of its own, so it is named a button. */}
			<summary role="button" className={`btn ${size}`} aria-label={accessibleName}>
				{icon}
				{label}
				<ChevronDown className={size === "btn-xs" ? "size-3" : "size-4"} />
			</summary>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: Choosing an item with the keyboard clicks it too, which closes the menu here. */}
			<ul
				className={`menu dropdown-content z-10 mt-1 rounded-box bg-base-100 p-2 shadow ${menuClassName}`}
				onClick={(event) => {
					if (event.target instanceof Element && event.target.closest("label") !== null) return;
					if (event.target instanceof Element && event.target.closest("button, a") !== null) close();
				}}
			>
				{children}
			</ul>
		</details>
	);
}

export interface MenuChoice<Value extends string> {
	value: Value;
	label: string;
	title?: string;
	icon?: LucideIcon;
}

// A menu of choices of one value, which marks the chosen one and shows it on its button.
export function ChoiceMenu<Value extends string>({
	choices,
	value,
	onChange,
	name,
	icon,
	align = "start",
	size = "btn-sm",
	className,
	menuClassName,
}: {
	choices: readonly MenuChoice<Value>[];
	value: Value;
	onChange: (value: Value) => void;
	// What is chosen, such as "Sort", which assistive technology says with the choice.
	name: string;
	// The button's icon, or else the chosen choice's own.
	icon?: LucideIcon;
	align?: "start" | "end";
	size?: "btn-xs" | "btn-sm";
	className?: string;
	menuClassName?: string;
}) {
	const current = choices.find((choice) => choice.value === value) ?? choices[0];
	const ButtonIcon = icon ?? current?.icon;
	const iconClassName = size === "btn-xs" ? "size-3.5" : "size-4";
	return (
		<MenuButton
			label={current?.label ?? ""}
			accessibleName={`${name}: ${current?.label ?? ""}`}
			icon={ButtonIcon === undefined ? null : <ButtonIcon className={iconClassName} />}
			align={align}
			size={size}
			className={className}
			menuClassName={menuClassName}
		>
			{choices.map((choice) => {
				const ChoiceIcon = choice.icon;
				return (
					<li key={choice.value}>
						<button
							type="button"
							aria-pressed={choice.value === value}
							title={choice.title}
							onClick={() => onChange(choice.value)}
						>
							{ChoiceIcon !== undefined && <ChoiceIcon className="size-3.5" />}
							<span className="flex-1">{choice.label}</span>
							<Check className={`size-4 ${choice.value === value ? "" : "invisible"}`} aria-hidden />
						</button>
					</li>
				);
			})}
		</MenuButton>
	);
}
