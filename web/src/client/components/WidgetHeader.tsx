import type { ReactNode } from "react";
import type { Widget } from "../../../shared/api.ts";
import { navigate } from "../router.tsx";
import { exportWidget } from "../widget-file.ts";
import { PageMenu } from "./ItemActions.tsx";
import { BackButton, PageHeaderBar, SidebarButton } from "./PageHeader.tsx";
import { confirmDeletingWidget, copyWidget, renameWidget, WidgetMenuItems } from "./WidgetMenuItems.tsx";

// The header of a widget's pages: a link back to `back`, the page above this one, the widget's name, `children` such
// as buttons of the page, and the widget's menu.
export function WidgetHeader({
	widget,
	back,
	children,
}: {
	widget: Widget | undefined;
	back: string;
	children?: ReactNode;
}) {
	return (
		<PageHeaderBar>
			<SidebarButton />
			<BackButton to={back} />
			<h1 className="min-w-0 flex-1 truncate font-semibold">{widget?.name ?? "Widget"}</h1>
			<div className="flex shrink-0 items-center justify-end gap-2">
				{children}
				{widget === undefined ? null : (
					<PageMenu label={`Actions for ${widget.name}`}>
						{(actions) => (
							<WidgetMenuItems
								onCopy={() => void copyWidget(widget, actions)}
								onExport={() => exportWidget(widget)}
								onRename={() => void renameWidget(widget, actions)}
								onDelete={async () => {
									if (await confirmDeletingWidget(widget, actions)) {
										navigate("/widgets", { replace: true });
									}
								}}
							/>
						)}
					</PageMenu>
				)}
			</div>
		</PageHeaderBar>
	);
}
