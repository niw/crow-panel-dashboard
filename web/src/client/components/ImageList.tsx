import ArrowDownUp from "lucide-react/icons/arrow-down-up";
import { useMemo } from "react";
import type { Bitmap } from "../../../shared/api.ts";
import { formatRelativeTime } from "../format.ts";
import { toBitmapPixels } from "../use-bitmaps.ts";
import { BitmapCanvas } from "./BitmapCanvas.tsx";
import { confirmDeletingImage, copyImage, ImageMenuItems, renameImage } from "./ImageMenuItems.tsx";
import { ItemList, type ListChoice } from "./ItemList.tsx";

const IMAGE_CHOICES: ListChoice[] = [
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

function ImageThumbnail({ image }: { image: Bitmap }) {
	const bitmap = useMemo(() => toBitmapPixels(image), [image]);
	return (
		<div className="flex size-12 items-center justify-center rounded-field bg-base-200 p-1">
			<BitmapCanvas bitmap={bitmap} className="max-h-full max-w-full" label={`Picture of ${image.name}`} />
		</div>
	);
}

export function ImageList() {
	return (
		<ItemList<Bitmap>
			path="/images"
			choices={IMAGE_CHOICES}
			emptyMessage="No images. Create one, and draw it or import a picture."
			menuLabel={(image) => `Actions for ${image.name}`}
			menu={(image, actions) => (
				<ImageMenuItems
					onCopy={() => void copyImage(image, actions)}
					onRename={() => void renameImage(image, actions)}
					onDelete={() => void confirmDeletingImage(image, actions)}
				/>
			)}
		>
			{(image) => (
				<ItemList.Row
					item={image}
					to={`/images/${image.id}`}
					leading={<ImageThumbnail image={image} />}
					menuLabel={`Actions for ${image.name}`}
					title={<span className="font-semibold">{image.name}</span>}
					details={`${image.width} × ${image.height}, changed ${formatRelativeTime(image.updatedAt)}`}
				/>
			)}
		</ItemList>
	);
}
