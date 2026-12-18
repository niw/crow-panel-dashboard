import type { ReactNode } from "react";

// The bar at the top of a tab of a panel, under its tabs: what the tab shows, when it needs telling, and the tab's
// actions at the end, on one line with it.
export function PanelBar({ description, children }: { description?: ReactNode; children?: ReactNode }) {
	return (
		<div className="flex min-h-6 flex-none items-center gap-2">
			<p className="min-w-0 flex-1 text-sm text-base-content/70">{description}</p>
			{children === undefined ? null : <div className="flex flex-none items-center gap-1">{children}</div>}
		</div>
	);
}
