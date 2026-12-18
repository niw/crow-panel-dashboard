import Copy from "lucide-react/icons/copy";
import Pencil from "lucide-react/icons/pencil";
import Trash2 from "lucide-react/icons/trash-2";
import { type Bitmap, MAX_BITMAP_NAME_LENGTH } from "../../../shared/api.ts";
import { createImage, deleteImage, updateImage } from "../api.ts";
import { navigate } from "../router.tsx";
import { showToast } from "../toasts.ts";
import { askConfirm, askText } from "./Dialogs.tsx";
import type { ItemActions } from "./ItemActions.tsx";

export async function renameImage(image: Bitmap, actions: ItemActions): Promise<void> {
	const name = await askText({
		title: "Rename the image",
		confirmLabel: "Rename",
		initialValue: image.name,
		maxLength: MAX_BITMAP_NAME_LENGTH,
	});
	if (name === null || name === image.name) {
		return;
	}
	await actions.run("Renaming…", async () => {
		await updateImage(image.id, { name });
		showToast("success", `Renamed to ${name}`);
	});
}

// Creates an image with the same pixels, and opens it.
export async function copyImage(image: Bitmap, actions: ItemActions): Promise<void> {
	await actions.run("Copying…", async () => {
		const copy = await createImage(`${image.name} copy`.slice(0, MAX_BITMAP_NAME_LENGTH), {
			width: image.width,
			height: image.height,
			data: image.data,
		});
		showToast("success", `Created ${copy.name}`);
		navigate(`/images/${copy.id}`);
	});
}

// Deletes the image after the user confirms, and tells whether it did.
export async function confirmDeletingImage(image: Bitmap, actions: ItemActions): Promise<boolean> {
	const isConfirmed = await askConfirm({
		title: `Delete ${image.name}?`,
		message: "Widgets that draw the image draw nothing in its place instead.",
		confirmLabel: "Delete",
		danger: true,
	});
	if (!isConfirmed) {
		return false;
	}
	let isDeleted = false;
	await actions.run("Deleting…", async () => {
		await deleteImage(image.id);
		showToast("success", `Deleted ${image.name}`);
		isDeleted = true;
	});
	return isDeleted;
}

export function ImageMenuItems({
	onCopy,
	onRename,
	onDelete,
}: {
	onCopy: () => void;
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
