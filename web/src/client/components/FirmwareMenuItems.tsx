import Trash2 from "lucide-react/icons/trash-2";
import Usb from "lucide-react/icons/usb";
import type { Device, FirmwareRelease } from "../../../shared/api.ts";
import { deleteFirmwareRelease, readFirmwarePart } from "../api.ts";
import type { FlashImage } from "../flasher.ts";
import { formatOffset } from "../flasher.ts";
import { isSerialAvailable } from "../serial-port.ts";
import { showToast } from "../toasts.ts";
import { askConfirm } from "./Dialogs.tsx";
import { FlashDialog } from "./FlashDialog.tsx";
import type { ItemActions } from "./ItemActions.tsx";

// The images of the release, read from the server.
export function readReleaseImages(release: FirmwareRelease): Promise<FlashImage[]> {
	return Promise.all(
		release.parts.map(async (part) => ({
			name: part.name,
			address: part.offset,
			data: await readFirmwarePart(release.id, part.name),
		})),
	);
}

// Deletes the release after the user confirms, and tells whether it did.
export async function confirmDeletingRelease(release: FirmwareRelease, actions: ItemActions): Promise<boolean> {
	const isConfirmed = await askConfirm({
		title: `Delete ${release.version}?`,
		message: "Devices that run it keep it. The same build can be published again.",
		confirmLabel: "Delete",
		danger: true,
	});
	if (!isConfirmed) {
		return false;
	}
	let isDeleted = false;
	await actions.run("Deleting…", async () => {
		await deleteFirmwareRelease(release.id);
		showToast("success", `Deleted ${release.version}`);
		isDeleted = true;
	});
	return isDeleted;
}

export function FirmwareMenuItems({ onInstall, onDelete }: { onInstall: () => void; onDelete: () => void }) {
	return (
		<>
			<li>
				<button type="button" disabled={!isSerialAvailable()} onClick={onInstall}>
					<Usb className="size-4" />
					Install on a device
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

// Writes the release to a device connected over USB, or only to `device`.
export function InstallReleaseDialog({
	release,
	device,
	onClose,
}: {
	release: FirmwareRelease;
	device?: Device;
	onClose: () => void;
}) {
	return (
		<FlashDialog
			title={device === undefined ? `Install ${release.version}` : `Update ${device.name} to ${release.version}`}
			deviceId={device?.id}
			load={() => readReleaseImages(release)}
			onClose={onClose}
		>
			{device?.firmware == null ? null : (
				<p className="text-sm">
					{device.name} runs {device.firmware.version}.
				</p>
			)}
			<p className="text-sm">
				This writes {release.parts.map((part) => `${part.name} at ${formatOffset(part.offset)}`).join(", ")}. The device
				keeps its Wi-Fi, its server URL, and its pairing.
			</p>
		</FlashDialog>
	);
}
