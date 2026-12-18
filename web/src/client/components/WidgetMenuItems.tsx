import Copy from "lucide-react/icons/copy";
import Download from "lucide-react/icons/download";
import Pencil from "lucide-react/icons/pencil";
import Trash2 from "lucide-react/icons/trash-2";
import { MAX_WIDGET_NAME_LENGTH, type Widget } from "../../../shared/api.ts";
import { createWidget, createWidgetImage, deleteWidget, updateWidget } from "../api.ts";
import { navigate } from "../router.tsx";
import { showToast } from "../toasts.ts";
import { askConfirm, askText } from "./Dialogs.tsx";
import type { ItemActions } from "./ItemActions.tsx";

export async function renameWidget(widget: Widget, actions: ItemActions): Promise<void> {
	const name = await askText({
		title: "Rename the widget",
		confirmLabel: "Rename",
		initialValue: widget.name,
		maxLength: MAX_WIDGET_NAME_LENGTH,
	});
	if (name === null || name === widget.name) {
		return;
	}
	await actions.run("Renaming…", async () => {
		await updateWidget(widget.id, { name });
		showToast("success", `Renamed to ${name}`);
	});
}

// Creates a widget with the widget's script and images, and opens it.
export async function copyWidget(widget: Widget, actions: ItemActions): Promise<void> {
	await actions.run("Copying…", async () => {
		const copy = await createWidget(`${widget.name} copy`.slice(0, MAX_WIDGET_NAME_LENGTH), {
			script: widget.script,
			definition: widget.definition,
		});
		for (const image of widget.images) {
			await createWidgetImage(copy.id, image.name, { width: image.width, height: image.height, data: image.data });
		}
		showToast("success", `Created ${copy.name}`);
		navigate(`/widgets/${copy.id}`);
	});
}

// Deletes the widget after the user confirms, and tells whether it did.
export async function confirmDeletingWidget(widget: Widget, actions: ItemActions): Promise<boolean> {
	const isConfirmed = await askConfirm({
		title: `Delete ${widget.name}?`,
		message: "Devices that show the widget show an error in its slot instead.",
		confirmLabel: "Delete",
		danger: true,
	});
	if (!isConfirmed) {
		return false;
	}
	let isDeleted = false;
	await actions.run("Deleting…", async () => {
		await deleteWidget(widget.id);
		showToast("success", `Deleted ${widget.name}`);
		isDeleted = true;
	});
	return isDeleted;
}

// The items of a widget's menu.
export function WidgetMenuItems({
	onCopy,
	onExport,
	onRename,
	onDelete,
}: {
	onCopy: () => void;
	onExport: () => void;
	onRename: () => void;
	onDelete: () => void;
}) {
	return (
		<>
			<li>
				<button type="button" onClick={onCopy}>
					<Copy className="size-4" />
					Make a copy
				</button>
			</li>
			<li>
				<button type="button" onClick={onExport}>
					<Download className="size-4" />
					Export
				</button>
			</li>
			<li>
				<button type="button" onClick={onRename}>
					<Pencil className="size-4" />
					Rename
				</button>
			</li>
			<li>
				<button type="button" className="text-error" onClick={onDelete}>
					<Trash2 className="size-4" />
					Delete
				</button>
			</li>
		</>
	);
}
