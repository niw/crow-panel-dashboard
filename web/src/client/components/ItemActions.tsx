import { type ReactNode, useState } from "react";
import { errorMessage } from "../api.ts";
import { showError } from "../toasts.ts";
import { ItemMenuButton, PopupMenu } from "./PopupMenu.tsx";

// What an item's menu can do: run an action, such as deleting, while what shows the item shows `status`.
// A failure shows as a toast.
export interface ItemActions {
	run: (status: string, action: () => Promise<void>) => Promise<void>;
}

export async function runShowingStatus(
	setStatus: (status: string | null) => void,
	status: string,
	action: () => Promise<void>,
): Promise<void> {
	setStatus(status);
	try {
		await action();
	} catch (error) {
		showError(errorMessage(error));
	} finally {
		setStatus(null);
	}
}

// The button of a page's header with the menu of what the page shows. A spinner stands in for the button while an
// action runs.
export function PageMenu({ label, children }: { label: string; children: (actions: ItemActions) => ReactNode }) {
	const [origin, setOrigin] = useState<HTMLElement | null>(null);
	const [status, setStatus] = useState<string | null>(null);
	if (status !== null) {
		return <span className="loading loading-spinner loading-xs" role="status" aria-label={status} />;
	}
	const actions: ItemActions = { run: (nextStatus, action) => runShowingStatus(setStatus, nextStatus, action) };
	return (
		<>
			<ItemMenuButton label={label} expanded={origin !== null} onOpen={(event) => setOrigin(event.currentTarget)} />
			{origin === null ? null : (
				<PopupMenu origin={origin} label={label} onClose={() => setOrigin(null)}>
					{children(actions)}
				</PopupMenu>
			)}
		</>
	);
}
