import CircleArrowUp from "lucide-react/icons/circle-arrow-up";
import Wifi from "lucide-react/icons/wifi";
import WifiOff from "lucide-react/icons/wifi-off";
import { DEVICE_ONLINE_GRACE_MS, type Device, type FirmwareRelease } from "../../../shared/api.ts";
import { formatRelativeTime } from "../format.ts";

// A device is online until its next fetch of the frame is late, as the server filters the list.
export function isDeviceOnline(device: Device, now = Date.now()): boolean {
	return now - device.nextFetchAt < DEVICE_ONLINE_GRACE_MS;
}

export function DeviceStatusBadge({ device }: { device: Device }) {
	if (isDeviceOnline(device)) {
		return (
			<span className="badge badge-success badge-soft badge-sm shrink-0 gap-1">
				<Wifi className="size-3" />
				Online
			</span>
		);
	}
	return (
		<span className="badge badge-soft badge-sm shrink-0 gap-1">
			<WifiOff className="size-3" />
			{device.lastSeenAt === 0 ? "Not connected yet" : `Seen ${formatRelativeTime(device.lastSeenAt)}`}
		</span>
	);
}

// Tells that the device runs older firmware than `update`, the latest release.
export function FirmwareUpdateBadge({ update }: { update: FirmwareRelease }) {
	return (
		<span className="badge badge-warning badge-soft badge-sm shrink-0 gap-1">
			<CircleArrowUp className="size-3" />
			{update.version} available
		</span>
	);
}
