import ArrowDownUp from "lucide-react/icons/arrow-down-up";
import Funnel from "lucide-react/icons/funnel";
import { useMemo, useState } from "react";
import type { Device } from "../../../shared/api.ts";
import { EMPTY_WIDGET_ID } from "../../../shared/config.ts";
import { layoutName } from "../../../shared/layouts.ts";
import { DEVICE_POLL_INTERVAL_MS, useAllWidgets, useLatestFirmwareRelease } from "../api.ts";
import { usePolling } from "../use-polling.ts";
import { confirmForgettingDevice, DeviceMenuItems, firmwareUpdateOf } from "./DeviceMenuItems.tsx";
import { InstallReleaseDialog } from "./FirmwareMenuItems.tsx";
import { ItemList, type ListChoice } from "./ItemList.tsx";
import { DeviceStatusBadge, FirmwareUpdateBadge } from "./StatusBadges.tsx";

const DEVICE_CHOICES: ListChoice[] = [
	{
		parameter: "status",
		name: "Status",
		icon: Funnel,
		choices: [
			{ value: "all", label: "Any status" },
			{ value: "online", label: "Online" },
			{ value: "offline", label: "Offline" },
		],
	},
	{
		parameter: "sort",
		name: "Sort",
		icon: ArrowDownUp,
		choices: [
			{ value: "name", label: "Name" },
			{ value: "seen", label: "Last seen" },
		],
	},
];

// The host and the port of the server URL that the device has, such as "192.168.1.10:5183".
function serverHostOf(device: Device): string | null {
	if (device.serverUrl === null) {
		return null;
	}
	try {
		return new URL(device.serverUrl).host;
	} catch {
		return device.serverUrl;
	}
}

// What the device shows and where it fetches it, such as "Main and side: Clock, Weather · 192.168.1.10:5183".
function displayOf(device: Device, widgetNames: ReadonlyMap<string, string>): string {
	const widgets = device.config.widgets
		.filter((widget) => widget.widgetId !== EMPTY_WIDGET_ID)
		.map((widget) => widgetNames.get(widget.widgetId) ?? "Deleted widget");
	const name = layoutName(device.config.layout, device.config.orientation);
	const display = `${name}: ${widgets.length === 0 ? "Empty" : widgets.join(", ")}`;
	const serverHost = serverHostOf(device);
	return serverHost === null ? display : `${display} · ${serverHost}`;
}

export function DeviceList() {
	// NOTE: A device's status follows its fetches, so the list is read again while it shows.
	const [pollCount, setPollCount] = useState(0);
	usePolling(() => setPollCount((count) => count + 1), DEVICE_POLL_INTERVAL_MS);
	const { data: widgetPage } = useAllWidgets();
	const widgetNames = useMemo(
		() => new Map((widgetPage?.items ?? []).map((widget) => [widget.id, widget.name])),
		[widgetPage],
	);
	const { release: latestRelease } = useLatestFirmwareRelease();
	const [updating, setUpdating] = useState<Device | null>(null);
	const updatingRelease = updating === null ? null : firmwareUpdateOf(updating, latestRelease);
	return (
		<>
			<ItemList<Device>
				path="/devices"
				choices={DEVICE_CHOICES}
				emptyMessage="No devices. Add one with Add device, or pair one with the code that it shows."
				version={pollCount}
				menuLabel={(device) => `Actions for ${device.name}`}
				menu={(device, actions) => (
					<DeviceMenuItems
						update={firmwareUpdateOf(device, latestRelease)}
						onUpdate={() => setUpdating(device)}
						onForget={() => void confirmForgettingDevice(device, actions)}
					/>
				)}
			>
				{(device) => {
					const update = firmwareUpdateOf(device, latestRelease);
					return (
						<ItemList.Row
							item={device}
							to={`/devices/${device.id}`}
							menuLabel={`Actions for ${device.name}`}
							title={<span className="font-semibold">{device.name}</span>}
							details={displayOf(device, widgetNames)}
							controls={
								<>
									{update === null ? null : <FirmwareUpdateBadge update={update} />}
									<DeviceStatusBadge device={device} />
								</>
							}
						/>
					);
				}}
			</ItemList>
			{updating === null || updatingRelease === null ? null : (
				<InstallReleaseDialog release={updatingRelease} device={updating} onClose={() => setUpdating(null)} />
			)}
		</>
	);
}
