import ArrowDownUp from "lucide-react/icons/arrow-down-up";
import type { Widget } from "../../../shared/api.ts";
import { formatRelativeTime } from "../format.ts";
import { exportWidget } from "../widget-file.ts";
import { ItemList, type ListChoice } from "./ItemList.tsx";
import { confirmDeletingWidget, copyWidget, renameWidget, WidgetMenuItems } from "./WidgetMenuItems.tsx";

const WIDGET_CHOICES: ListChoice[] = [
	{
		parameter: "sort",
		name: "Sort",
		icon: ArrowDownUp,
		choices: [
			{ value: "updated", label: "Last changed" },
			{ value: "name", label: "Name" },
		],
	},
];

export function WidgetList() {
	return (
		<ItemList<Widget>
			path="/widgets"
			choices={WIDGET_CHOICES}
			emptyMessage="No widgets match."
			menuLabel={(widget) => `Actions for ${widget.name}`}
			menu={(widget, actions) => (
				<WidgetMenuItems
					onCopy={() => void copyWidget(widget, actions)}
					onExport={() => exportWidget(widget)}
					onRename={() => void renameWidget(widget, actions)}
					onDelete={() => void confirmDeletingWidget(widget, actions)}
				/>
			)}
		>
			{(widget) => (
				<ItemList.Row
					item={widget}
					to={`/widgets/${widget.id}`}
					menuLabel={`Actions for ${widget.name}`}
					title={<span className="font-semibold">{widget.name}</span>}
					details={`Changed ${formatRelativeTime(widget.updatedAt)}`}
				/>
			)}
		</ItemList>
	);
}
