import Pencil from "lucide-react/icons/pencil";
import Plus from "lucide-react/icons/plus";
import Trash2 from "lucide-react/icons/trash-2";
import { useMemo, useTransition } from "react";
import { type Bitmap, MAX_WIDGET_IMAGES, WIDGET_IMAGE_NAME_PATTERN, type Widget } from "../../../shared/api.ts";
import { createWidgetImage, deleteWidgetImage, errorMessage, updateWidgetImage } from "../api.ts";
import { Link, navigate } from "../router.tsx";
import { showError, showToast } from "../toasts.ts";
import { toBitmapPixels } from "../use-bitmaps.ts";
import { BitmapCanvas } from "./BitmapCanvas.tsx";
import { askConfirm, askText } from "./Dialogs.tsx";
import { PanelBar } from "./PanelBar.tsx";

const NAME_NOTE = "The script draws it as images.<name>. A lowercase letter, then lowercase letters, digits, or _.";

// Asks for a name that a script can use, again while the name is not one, or resolves null when the user cancels.
async function askImageName(title: string, confirmLabel: string, initialValue?: string): Promise<string | null> {
	let value = initialValue;
	for (;;) {
		const name = await askText({ title, confirmLabel, initialValue: value, note: NAME_NOTE, maxLength: 40 });
		if (name === null || WIDGET_IMAGE_NAME_PATTERN.test(name)) {
			return name;
		}
		showError(`${name} is not a name that a script can use.`);
		value = name;
	}
}

// The path of the page that edits the widget's image.
export function widgetImagePath(widgetId: string, imageId: string): string {
	return `/widgets/${widgetId}/images/${imageId}`;
}

export async function renameWidgetImage(widget: Widget, image: Bitmap): Promise<void> {
	const name = await askImageName("Rename the image", "Rename", image.name);
	if (name === null || name === image.name) {
		return;
	}
	try {
		await updateWidgetImage(widget.id, image.id, { name });
		showToast("success", `Renamed to ${name}. Change images.${image.name} in the script to images.${name}.`);
	} catch (error) {
		showError(errorMessage(error));
	}
}

// Deletes the image after the user confirms, and tells whether it did.
export async function confirmDeletingWidgetImage(widget: Widget, image: Bitmap): Promise<boolean> {
	const isConfirmed = await askConfirm({
		title: `Delete ${image.name}?`,
		message: `The script gets nil for images.${image.name}, and draws nothing in its place.`,
		confirmLabel: "Delete",
		danger: true,
	});
	if (!isConfirmed) {
		return false;
	}
	try {
		await deleteWidgetImage(widget.id, image.id);
		showToast("success", `Deleted ${image.name}`);
		return true;
	} catch (error) {
		showError(errorMessage(error));
		return false;
	}
}

function WidgetImageRow({ widget, image }: { widget: Widget; image: Bitmap }) {
	const bitmap = useMemo(() => toBitmapPixels(image), [image]);
	return (
		<li className="list-row items-center">
			<Link
				to={widgetImagePath(widget.id, image.id)}
				className="flex size-12 items-center justify-center rounded-field bg-base-200 p-1"
				aria-label={`Edit ${image.name}`}
			>
				<BitmapCanvas bitmap={bitmap} className="max-h-full max-w-full" label={`Picture of ${image.name}`} />
			</Link>
			<Link to={widgetImagePath(widget.id, image.id)} className="min-w-0">
				<div className="truncate font-mono text-sm font-semibold">images.{image.name}</div>
				<div className="text-xs text-base-content/60">{`${image.width} × ${image.height}`}</div>
			</Link>
			<div className="flex gap-1">
				<button
					type="button"
					className="btn btn-ghost btn-square btn-sm"
					aria-label={`Rename ${image.name}`}
					onClick={() => void renameWidgetImage(widget, image)}
				>
					<Pencil className="size-4" />
				</button>
				<button
					type="button"
					className="btn btn-ghost btn-square btn-sm text-error"
					aria-label={`Delete ${image.name}`}
					onClick={() => void confirmDeletingWidgetImage(widget, image)}
				>
					<Trash2 className="size-4" />
				</button>
			</div>
		</li>
	);
}

// The widget's own images, such as its icons, which its script draws by their names.
export function WidgetImages({ widget }: { widget: Widget }) {
	const [isPending, startTransition] = useTransition();
	const isFull = widget.images.length >= MAX_WIDGET_IMAGES;

	const add = () =>
		startTransition(async () => {
			const name = await askImageName("New image", "Create");
			if (name === null) {
				return;
			}
			try {
				const image = await createWidgetImage(widget.id, name);
				navigate(widgetImagePath(widget.id, image.id));
			} catch (error) {
				showError(errorMessage(error));
			}
		});

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-1.5">
			<PanelBar>
				<button
					type="button"
					className="btn btn-primary btn-xs"
					disabled={isPending || isFull}
					title={isFull ? `A widget has at most ${MAX_WIDGET_IMAGES} images` : undefined}
					onClick={add}
				>
					<Plus className="size-3.5" />
					New image
				</button>
			</PanelBar>
			<div className="flex min-h-0 flex-1 flex-col gap-3 scroll-panel">
				{widget.images.length === 0 ? (
					<p className="text-sm text-base-content/60">No images. Create one, or ask the agent to draw one.</p>
				) : (
					<ul className="list rounded-box bg-base-200/50">
						{widget.images.map((image) => (
							<WidgetImageRow key={image.id} widget={widget} image={image} />
						))}
					</ul>
				)}
			</div>
		</div>
	);
}
