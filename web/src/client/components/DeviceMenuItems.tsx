import Unlink from "lucide-react/icons/unlink";
import Usb from "lucide-react/icons/usb";
import type { Device, FirmwareRelease } from "../../../shared/api.ts";
import { forgetDevice } from "../api.ts";
import { isSerialAvailable } from "../serial-port.ts";
import { showToast } from "../toasts.ts";
import { askConfirm } from "./Dialogs.tsx";
import type { ItemActions } from "./ItemActions.tsx";

// The latest release when the device runs another build, which it can be updated to, or null. A device that has not
// told its firmware yet has none.
export function firmwareUpdateOf(
	device: Device,
	latestRelease: FirmwareRelease | null | undefined,
): FirmwareRelease | null {
	return device.firmware !== null && latestRelease != null && latestRelease.appSha256 !== device.firmware.appSha256
		? latestRelease
		: null;
}

// Unpairs the device after the user confirms, and tells whether it did.
export async function confirmForgettingDevice(device: Device, actions: ItemActions): Promise<boolean> {
	const isConfirmed = await askConfirm({
		title: `Forget ${device.name}?`,
		message: "The device is unpaired and shows a pairing code again at its next fetch. Its display settings are kept.",
		confirmLabel: "Forget",
		danger: true,
	});
	if (!isConfirmed) {
		return false;
	}
	let isForgotten = false;
	await actions.run("Forgetting…", async () => {
		await forgetDevice(device.id);
		showToast("success", `Forgot ${device.name}`);
		isForgotten = true;
	});
	return isForgotten;
}

// The items of a device's menu, with an update of its firmware to `update` over USB when there is one.
export function DeviceMenuItems({
	update,
	onUpdate,
	onForget,
}: {
	update: FirmwareRelease | null;
	onUpdate: () => void;
	onForget: () => void;
}) {
	return (
		<>
			{update === null ? null : (
				<li>
					<button type="button" disabled={!isSerialAvailable()} onClick={onUpdate}>
						<Usb className="size-4" />
						Update firmware to {update.version}
					</button>
				</li>
			)}
			<li>
				<button type="button" className="text-error" onClick={onForget}>
					<Unlink className="size-4" />
					Forget
				</button>
			</li>
		</>
	);
}
