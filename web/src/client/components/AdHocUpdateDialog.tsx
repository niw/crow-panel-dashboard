import X from "lucide-react/icons/x";
import { useState } from "react";
import { FIRMWARE_FLASH_SIZE } from "../../../shared/api.ts";
import { defaultOffset, formatOffset, parseOffset } from "../flasher.ts";
import { formatSize } from "../format.ts";
import { FlashDialog } from "./FlashDialog.tsx";

// A file that the user chose, and the offset to write it at, as typed.
interface ChosenImage {
	file: File;
	offset: string;
}

// Writes the images of a build that is not published, such as one from this computer, to a device over USB.
export function AdHocUpdateDialog({ onClose }: { onClose: () => void }) {
	const [images, setImages] = useState<ChosenImage[]>([]);
	const offsets = images.map((image) => parseOffset(image.offset, FIRMWARE_FLASH_SIZE));
	const canStart = images.length > 0 && offsets.every((offset) => offset !== undefined);

	const choose = (files: FileList | null) => {
		const chosen = Array.from(files ?? [], (file) => ({ file, offset: formatOffset(defaultOffset(file.name)) }));
		setImages((current) =>
			[...current.filter((image) => !chosen.some((next) => next.file.name === image.file.name)), ...chosen].sort(
				(left, right) =>
					(parseOffset(left.offset, FIRMWARE_FLASH_SIZE) ?? 0) - (parseOffset(right.offset, FIRMWARE_FLASH_SIZE) ?? 0),
			),
		);
	};

	return (
		<FlashDialog
			title="Ad hoc update"
			canStart={canStart}
			load={() =>
				Promise.all(
					images.map(async (image, index) => ({
						name: image.file.name,
						address: offsets[index] ?? 0,
						data: new Uint8Array(await image.file.arrayBuffer()),
					})),
				)
			}
			onClose={onClose}
		>
			<p className="text-sm">
				Write a build without publishing it, such as the <code>.bin</code> files in <code>firmware/build</code>. The app
				alone updates the firmware, and the bootloader and the partition table go with it when they changed.
			</p>
			<input
				type="file"
				accept=".bin,application/octet-stream"
				multiple
				className="file-input file-input-sm w-full"
				aria-label="Images"
				onChange={(event) => {
					choose(event.target.files);
					event.target.value = "";
				}}
			/>
			{images.length === 0 ? null : (
				<ul className="list rounded-box border border-base-300">
					{images.map((image, index) => (
						<li key={image.file.name} className="list-row items-center py-2">
							<div className="list-col-grow flex min-w-0 flex-col">
								<span className="truncate text-sm">{image.file.name}</span>
								<span className="text-xs text-base-content/60">{formatSize(image.file.size)}</span>
							</div>
							<input
								className={`input input-sm w-28 font-mono ${offsets[index] === undefined ? "input-error" : ""}`}
								aria-label={`Offset of ${image.file.name}`}
								value={image.offset}
								onChange={(event) =>
									setImages((current) =>
										current.map((candidate) =>
											candidate === image ? { ...candidate, offset: event.target.value } : candidate,
										),
									)
								}
							/>
							<button
								type="button"
								className="btn btn-ghost btn-xs btn-square"
								aria-label={`Remove ${image.file.name}`}
								title="Remove"
								onClick={() => setImages((current) => current.filter((candidate) => candidate !== image))}
							>
								<X className="size-4" />
							</button>
						</li>
					))}
				</ul>
			)}
		</FlashDialog>
	);
}
