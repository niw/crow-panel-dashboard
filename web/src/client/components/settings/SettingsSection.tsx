import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { errorMessage } from "../../api.ts";
import { ErrorAlert } from "../ErrorAlert.tsx";

// What a settings section shows in place: that its data did not load.
export interface SettingsMessages {
	error: string | null;
}

// The messages of a section from the errors of what it reads, the first of which shows.
export function messagesOf(...errors: unknown[]): SettingsMessages {
	const error = errors.find((candidate) => candidate !== undefined);
	return { error: error === undefined ? null : errorMessage(error) };
}

// One section of a settings item: its title with its state and its actions, what it is for, whether its data did
// not load, and then its content.
export function SettingsSection({
	title,
	icon: Icon,
	badge,
	description,
	actions,
	messages,
	children,
}: {
	title: string;
	icon?: LucideIcon;
	// What state the section's subject is in, such as whether it is set up, next to the title.
	badge?: ReactNode;
	description?: ReactNode;
	actions?: ReactNode;
	messages?: SettingsMessages;
	children?: ReactNode;
}) {
	return (
		<section className="flex flex-col gap-3">
			<div className="flex min-h-8 flex-wrap items-center gap-2">
				<h2 className="flex min-w-0 flex-1 items-center gap-2 font-semibold">
					{Icon !== undefined && <Icon className="size-4 shrink-0" />}
					{title}
					{badge}
				</h2>
				{actions}
			</div>
			{description !== undefined && <p className="text-base-content/70">{description}</p>}
			{messages !== undefined && <SettingsAlerts messages={messages} />}
			{children}
		</section>
	);
}

// What a settings section shows in place, such as that its data did not load.
export function SettingsAlerts({ messages }: { messages: SettingsMessages }) {
	if (messages.error === null) return null;
	return <ErrorAlert message={messages.error} />;
}

// A labelled field of a form, with a hint under it. A hidden label is only for assistive technology, such as when
// the section's title already says it.
export function SettingsField({
	label,
	labelHidden = false,
	hint,
	children,
}: {
	label: string;
	labelHidden?: boolean;
	hint?: ReactNode;
	children: ReactNode;
}) {
	return (
		<fieldset className="fieldset py-0">
			<legend className={labelHidden ? "sr-only" : "fieldset-legend"}>{label}</legend>
			{children}
			{hint !== undefined && <p className="label whitespace-normal">{hint}</p>}
		</fieldset>
	);
}
