import ChevronDown from "lucide-react/icons/chevron-down";
import ChevronUp from "lucide-react/icons/chevron-up";
import Palette from "lucide-react/icons/palette";
import { useState } from "react";
import { THEME_NAMES, type ThemeName, type ThemePreference, useThemePreference } from "../../theme.ts";
import { SettingsField, SettingsSection } from "./SettingsSection.tsx";

const THEME_CHOICES: ThemePreference[] = ["system", ...THEME_NAMES];

// System and daisyUI's light and dark themes, which show without asking for more.
const MAIN_THEME_CHOICE_COUNT = 3;

function themeLabel(preference: ThemePreference): string {
	return preference.charAt(0).toUpperCase() + preference.slice(1);
}

// The theme of the app in this browser, from daisyUI's themes. Each choice shows in its own theme's colors. The
// rest of daisyUI's themes stay folded until asked for, except the chosen one.
export function ThemeSection() {
	const { preference, setPreference } = useThemePreference();
	const [showsAll, setShowsAll] = useState(false);
	const choices = showsAll
		? THEME_CHOICES
		: THEME_CHOICES.filter((choice, index) => index < MAIN_THEME_CHOICE_COUNT || choice === preference);
	return (
		<SettingsSection title="Theme" icon={Palette}>
			<SettingsField label="Theme" labelHidden hint="System follows the light or dark setting of the device.">
				<div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2">
					{choices.map((choice) => (
						<label
							key={choice}
							className="cursor-pointer rounded-field outline-offset-2 has-checked:outline-2 has-checked:outline-base-content has-focus-visible:outline-2 has-focus-visible:outline-primary"
						>
							<input
								type="radio"
								name="theme"
								className="sr-only"
								checked={choice === preference}
								onChange={() => setPreference(choice)}
							/>
							<ThemeSample theme={choice} />
						</label>
					))}
				</div>
				<button
					type="button"
					className="btn btn-ghost btn-xs w-fit justify-self-start font-normal"
					aria-expanded={showsAll}
					onClick={() => setShowsAll(!showsAll)}
				>
					{showsAll ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
					{showsAll ? "Fewer themes" : "More themes"}
				</button>
			</SettingsField>
		</SettingsSection>
	);
}

// A theme's name on its own base color, with its main colors beside it. System has no colors of its own, so it
// shows the light and the dark theme that it switches between.
function ThemeSample({ theme }: { theme: ThemePreference }) {
	const samples: ThemeName[] = theme === "system" ? ["light", "dark"] : [theme];
	return (
		<span className="flex h-9 overflow-hidden rounded-field border border-base-300">
			{samples.map((sample, index) => (
				<span
					key={sample}
					data-theme={sample}
					className="flex min-w-0 flex-1 items-center gap-2 bg-base-100 px-2.5 text-base-content"
				>
					{index === 0 && <span className="min-w-0 flex-1 truncate">{themeLabel(theme)}</span>}
					{theme !== "system" && (
						<span className="flex shrink-0 gap-0.5" aria-hidden>
							<span className="h-4 w-1.5 rounded-full bg-primary" />
							<span className="h-4 w-1.5 rounded-full bg-secondary" />
							<span className="h-4 w-1.5 rounded-full bg-accent" />
							<span className="h-4 w-1.5 rounded-full bg-neutral" />
						</span>
					)}
				</span>
			))}
		</span>
	);
}
