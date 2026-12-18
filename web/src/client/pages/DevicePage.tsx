import MonitorSmartphone from "lucide-react/icons/monitor-smartphone";
import RotateCcw from "lucide-react/icons/rotate-ccw";
import Save from "lucide-react/icons/save";
import Usb from "lucide-react/icons/usb";
import { useActionState, useMemo, useState, useTransition } from "react";
import { type Device, MAX_DEVICE_NAME_LENGTH } from "../../../shared/api.ts";
import { DISPLAY_ORIENTATIONS, type DisplayOrientation } from "../../../shared/canvas.ts";
import { type DeviceConfig, emptyWidgetConfig } from "../../../shared/config.ts";
import { LAYOUTS, type LayoutId } from "../../../shared/layouts.ts";
import { errorMessage, updateDevice, useAllWidgets, useDevice, useLatestFirmwareRelease } from "../api.ts";
import { confirmForgettingDevice, DeviceMenuItems, firmwareUpdateOf } from "../components/DeviceMenuItems.tsx";
import { InstallReleaseDialog } from "../components/FirmwareMenuItems.tsx";
import { FramePreview } from "../components/FramePreview.tsx";
import { PageMenu } from "../components/ItemActions.tsx";
import { LayoutPicker } from "../components/LayoutPicker.tsx";
import { PageContent, PageError, PageHeader, PageLoading } from "../components/PageHeader.tsx";
import { PageColumn, PageSection } from "../components/PageSection.tsx";
import { DeviceStatusBadge, FirmwareUpdateBadge } from "../components/StatusBadges.tsx";
import { TimeZonePicker } from "../components/TimeZonePicker.tsx";
import { WidgetEditor } from "../components/WidgetEditor.tsx";
import { formatRelativeTime } from "../format.ts";
import { navigate, useParams } from "../router.tsx";
import { isSerialAvailable } from "../serial-port.ts";
import { showError, showToast } from "../toasts.ts";

const ORIENTATION_LABELS: Record<DisplayOrientation, string> = {
	landscape: "Landscape (0°)",
	portrait: "Portrait (90°)",
	"landscape-inverted": "Landscape (180°)",
	"portrait-inverted": "Portrait (270°)",
};

function changeLayout(config: DeviceConfig, layout: LayoutId): DeviceConfig {
	// Keeps the widgets of the slots that remain.
	const widgets = LAYOUTS[layout].slots.map((_, index) => config.widgets[index] ?? emptyWidgetConfig());
	return { ...config, layout, widgets };
}

// The preview, the layout, and the widget of each slot, saved together.
function DisplaySection({ device }: { device: Device }) {
	const [config, setConfig] = useState(device.config);
	const [isPending, startTransition] = useTransition();
	const { data: widgetPage } = useAllWidgets();
	const widgets = useMemo(() => widgetPage?.items ?? [], [widgetPage]);
	const isDirty = JSON.stringify(config) !== JSON.stringify(device.config);

	const save = () =>
		startTransition(async () => {
			try {
				const saved = await updateDevice(device.id, {
					config: { ...config, timeZone: device.config.timeZone },
				});
				setConfig(saved.config);
				showToast("success", "Saved. Press Menu on the device to show it now.");
			} catch (error) {
				showError(errorMessage(error));
			}
		});

	return (
		<PageSection
			title="Display"
			actions={
				<div className="flex gap-2">
					<button
						type="button"
						className="btn btn-ghost btn-sm"
						disabled={!isDirty || isPending}
						onClick={() => setConfig(device.config)}
					>
						<RotateCcw className="size-4" />
						Revert
					</button>
					<button type="button" className="btn btn-primary btn-sm" disabled={!isDirty || isPending} onClick={save}>
						<Save className="size-4" />
						Save
					</button>
				</div>
			}
		>
			<fieldset className="fieldset">
				<legend className="fieldset-legend">Orientation</legend>
				<div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
					{DISPLAY_ORIENTATIONS.map((orientation) => (
						<button
							key={orientation}
							type="button"
							className={`btn btn-sm ${config.orientation === orientation ? "btn-primary" : "btn-soft"}`}
							aria-pressed={config.orientation === orientation}
							disabled={isPending}
							onClick={() => setConfig((current) => ({ ...current, orientation }))}
						>
							{ORIENTATION_LABELS[orientation]}
						</button>
					))}
				</div>
				<p className="label">Angles are clockwise from the standard landscape position.</p>
			</fieldset>
			<FramePreview config={{ ...config, timeZone: device.config.timeZone }} widgets={widgets} />
			<p className="text-sm text-base-content/60">
				The device draws the widgets itself, and picks up saved changes when it next fetches its screen, within 15
				minutes, or right away when its Menu button is pressed.
			</p>
			<fieldset className="fieldset">
				<legend className="fieldset-legend">Layout</legend>
				<LayoutPicker
					value={config.layout}
					orientation={config.orientation}
					onChange={(layout) => setConfig((current) => changeLayout(current, layout))}
				/>
			</fieldset>
			<div className="grid gap-4 lg:grid-cols-2">
				{config.widgets.map((widget, index) => (
					<WidgetEditor
						// biome-ignore lint/suspicious/noArrayIndexKey: Widgets are identified by their slot.
						key={index}
						title={`Slot ${index + 1}`}
						widget={widget}
						widgets={widgets}
						onChange={(updated) =>
							setConfig({
								...config,
								widgets: config.widgets.map((current, slot) => (slot === index ? updated : current)),
							})
						}
					/>
				))}
			</div>
		</PageSection>
	);
}

interface SettingsFormState {
	error: string | null;
}

// The name and the time zone of the device.
function SettingsSection({ device }: { device: Device }) {
	const [timeZone, setTimeZone] = useState(device.config.timeZone);
	const [state, action, isPending] = useActionState(
		async (_state: SettingsFormState, form: FormData): Promise<SettingsFormState> => {
			try {
				await updateDevice(device.id, {
					name: String(form.get("name") ?? ""),
					config: { ...device.config, timeZone: String(form.get("timeZone") ?? device.config.timeZone) },
				});
				showToast("success", "Saved. Press Menu on the device to show it now.");
				return { error: null };
			} catch (error) {
				return { error: errorMessage(error) };
			}
		},
		{ error: null },
	);

	return (
		<PageSection title="Settings">
			<form action={action} className="flex flex-col gap-2">
				<fieldset className="fieldset">
					<legend className="fieldset-legend">Name</legend>
					<input
						id="device-name"
						name="name"
						className="input w-full"
						defaultValue={device.name}
						maxLength={MAX_DEVICE_NAME_LENGTH}
						required
					/>
				</fieldset>
				<fieldset className="fieldset">
					<legend className="fieldset-legend">Time zone</legend>
					<TimeZonePicker id="device-time-zone" value={timeZone} onChange={setTimeZone} />
					<input type="hidden" name="timeZone" value={timeZone} />
					<p className="label">The clock shows the time in this time zone.</p>
				</fieldset>
				{state.error === null ? null : <p className="text-sm text-error">{state.error}</p>}
				<button type="submit" className="btn btn-primary btn-sm self-end" disabled={isPending}>
					<Save className="size-4" />
					Save
				</button>
			</form>
		</PageSection>
	);
}

export function DevicePage() {
	const { deviceId = "" } = useParams();
	const { data: device, error } = useDevice(deviceId);
	const { release: latestRelease } = useLatestFirmwareRelease();
	const update = device === undefined ? null : firmwareUpdateOf(device, latestRelease);
	const [isUpdating, setIsUpdating] = useState(false);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={MonitorSmartphone} back="/devices" title={device?.name ?? "Device"}>
				{device === undefined ? null : (
					<PageMenu label={`Actions for ${device.name}`}>
						{(actions) => (
							<DeviceMenuItems
								update={update}
								onUpdate={() => setIsUpdating(true)}
								onForget={async () => {
									if (await confirmForgettingDevice(device, actions)) {
										navigate("/devices", { replace: true });
									}
								}}
							/>
						)}
					</PageMenu>
				)}
			</PageHeader>
			{error !== undefined ? (
				<PageError>This device is not paired.</PageError>
			) : device === undefined ? (
				<PageLoading message="Loading the device" />
			) : (
				<PageContent>
					<PageColumn>
						<PageSection title="Status" actions={<DeviceStatusBadge device={device} />}>
							<div className="overflow-x-auto">
								<table className="table table-sm">
									<tbody>
										<tr>
											<th>Last seen</th>
											<td>{device.lastSeenAt === 0 ? "Not connected yet" : formatRelativeTime(device.lastSeenAt)}</td>
										</tr>
										<tr>
											<th>Server URL</th>
											<td className="font-mono text-xs break-all">{device.serverUrl ?? "Not connected yet"}</td>
										</tr>
										<tr>
											<th>Firmware</th>
											<td>
												<div className="flex flex-wrap items-center gap-2">
													{device.firmware?.version ?? "Not told yet"}
													{update === null ? null : (
														<>
															<FirmwareUpdateBadge update={update} />
															<button
																type="button"
																className="btn btn-primary btn-xs"
																disabled={!isSerialAvailable()}
																onClick={() => setIsUpdating(true)}
															>
																<Usb className="size-3" />
																Update over USB
															</button>
														</>
													)}
												</div>
											</td>
										</tr>
										<tr>
											<th>Device ID</th>
											<td className="font-mono text-xs">{device.id}</td>
										</tr>
									</tbody>
								</table>
							</div>
						</PageSection>
						<DisplaySection device={device} />
						<SettingsSection device={device} />
					</PageColumn>
				</PageContent>
			)}
			{device === undefined || update === null || !isUpdating ? null : (
				<InstallReleaseDialog release={update} device={device} onClose={() => setIsUpdating(false)} />
			)}
		</div>
	);
}
