import Bluetooth from "lucide-react/icons/bluetooth";
import MonitorSmartphone from "lucide-react/icons/monitor-smartphone";
import Usb from "lucide-react/icons/usb";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { FirmwareRelease } from "../../../shared/api.ts";
import { claimDevice, errorMessage, useLatestFirmwareRelease } from "../api.ts";
import { connectBluetooth, isBluetoothAvailable } from "../bluetooth.ts";
import { ErrorAlert } from "../components/ErrorAlert.tsx";
import { readReleaseImages } from "../components/FirmwareMenuItems.tsx";
import { FlashProgressView } from "../components/FlashProgress.tsx";
import { PageContent, PageHeader } from "../components/PageHeader.tsx";
import { PageColumn, PageSection } from "../components/PageSection.tsx";
import { readDeviceServerUrl, rememberDeviceServerUrl } from "../device-server-url.ts";
import { isCancelled, type SetupConnection, type SetupStatus } from "../device-setup.ts";
import { type FlashProgress, flash } from "../flasher.ts";
import { Link } from "../router.tsx";
import { isSerialAvailable, requestDevicePort } from "../serial-port.ts";
import { NoAnswerError, openSerialSetup, type SerialSetupConnection } from "../serial-setup.ts";

// How long a device has to start in setup mode after its firmware was written.
const RESTART_WAIT_MS = 20_000;

type Step =
	| { kind: "connect" }
	// The device on the port did not answer, since it is not in setup mode or has no firmware yet.
	| { kind: "unanswered"; port: SerialPort }
	| { kind: "firmware"; port: SerialPort; connection: SerialSetupConnection }
	| { kind: "installing"; release: FirmwareRelease; progress: FlashProgress }
	| { kind: "network"; connection: SetupConnection }
	| { kind: "applying"; connection: SetupConnection; state: SetupStatus["state"] }
	| { kind: "done"; name: string; ip: string; deviceId: string };

const STAGES = ["Connect", "Firmware", "Wi-Fi", "Pair"] as const;

const STAGE_OF_STEP: Record<Step["kind"], number> = {
	connect: 0,
	unanswered: 0,
	firmware: 1,
	installing: 1,
	network: 2,
	applying: 2,
	done: 3,
};

const APPLYING_LABELS: Record<SetupStatus["state"], string> = {
	waiting: "Sending the settings…",
	connecting: "Connecting to Wi-Fi…",
	connected: "Connected",
	failed: "Failed",
};

// Adds a device: connects to it in setup mode over USB or over Bluetooth, brings its firmware up to the latest release
// over USB, skipping that when it runs the latest, gives it Wi-Fi and the server URL, and pairs it once it connects.
export function AddDevicePage() {
	const [step, setStep] = useState<Step>({ kind: "connect" });
	const [error, setError] = useState<string | null>(null);
	const [isBusy, setIsBusy] = useState(false);
	const { release: latestRelease } = useLatestFirmwareRelease();
	// NOTE: The latest release can load after the device answers, so the step moves on whenever both are known.
	useEffect(() => {
		if (step.kind === "firmware" && latestRelease?.appSha256 === step.connection.firmware.appSha256) {
			setStep({ kind: "network", connection: step.connection });
		}
	}, [step, latestRelease]);
	// The connection to let go of when the page closes.
	const connectionRef = useRef<SetupConnection | null>(null);
	useEffect(
		() => () => {
			void connectionRef.current?.close();
			connectionRef.current = null;
		},
		[],
	);

	const hold = (connection: SetupConnection) => {
		connectionRef.current = connection;
	};
	const release = async () => {
		const connection = connectionRef.current;
		connectionRef.current = null;
		await connection?.close();
	};
	const run = async (action: () => Promise<void>) => {
		setError(null);
		setIsBusy(true);
		try {
			await action();
		} catch (cause) {
			if (!isCancelled(cause)) setError(errorMessage(cause));
		} finally {
			setIsBusy(false);
		}
	};

	const openUsb = async (port: SerialPort, waitMs: number) => {
		try {
			const connection = await openSerialSetup(port, waitMs);
			hold(connection);
			setStep({ kind: "firmware", port, connection });
		} catch (cause) {
			if (!(cause instanceof NoAnswerError)) throw cause;
			setStep({ kind: "unanswered", port });
		}
	};

	const install = async (port: SerialPort, firmware: FirmwareRelease) => {
		await release();
		setStep({ kind: "installing", release: firmware, progress: { step: "connecting" } });
		try {
			await flash(port, await readReleaseImages(firmware), (progress) =>
				setStep({ kind: "installing", release: firmware, progress }),
			);
		} catch (cause) {
			setStep({ kind: "unanswered", port });
			throw cause;
		}
		await openUsb(port, RESTART_WAIT_MS);
	};

	const apply = async (connection: SetupConnection, event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const ssid = String(form.get("ssid") ?? "");
		const password = String(form.get("password") ?? "");
		const serverUrl = String(form.get("serverUrl") ?? "").trim();
		rememberDeviceServerUrl(serverUrl);
		await run(async () => {
			setStep({ kind: "applying", connection, state: "waiting" });
			let status: SetupStatus;
			try {
				status = await connection.apply(
					{ ssid, password: password === "" && ssid === connection.savedSsid ? undefined : password, serverUrl },
					(update) => setStep({ kind: "applying", connection, state: update.state }),
				);
			} catch (cause) {
				await release();
				setStep({ kind: "connect" });
				throw cause;
			}
			if (status.state !== "connected") {
				setStep({ kind: "network", connection });
				throw new Error("The device could not connect to Wi-Fi. Check the network name and password.");
			}
			await release();
			await claimDevice(status.deviceId, connection.name);
			setStep({ kind: "done", name: connection.name, ip: status.ip, deviceId: status.deviceId });
		});
	};

	const startOver = () =>
		void run(async () => {
			await release();
			setStep({ kind: "connect" });
		});

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<PageHeader icon={MonitorSmartphone} back="/devices" title="Add device" />
			<PageContent>
				<PageColumn>
					<ul className="steps w-full text-sm">
						{STAGES.map((stage, index) => (
							<li key={stage} className={`step ${index <= STAGE_OF_STEP[step.kind] ? "step-primary" : ""}`}>
								{stage}
							</li>
						))}
					</ul>
					<PageSection title={STAGES[STAGE_OF_STEP[step.kind]]}>
						{step.kind === "connect" ? (
							<ConnectStep
								isBusy={isBusy}
								onUsb={() =>
									void run(async () => {
										await openUsb(await requestDevicePort(), 0);
									})
								}
								onBluetooth={() =>
									void run(async () => {
										const connection = await connectBluetooth();
										hold(connection);
										setStep({ kind: "network", connection });
									})
								}
							/>
						) : step.kind === "unanswered" ? (
							<>
								<p className="text-sm">
									The device did not answer. Hold its Exit button for 2 seconds until it shows Setup, and try again. A
									new CrowPanel answers once it has the firmware.
								</p>
								<Actions>
									<button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={startOver}>
										Start over
									</button>
									{latestRelease == null ? null : (
										<button
											type="button"
											className="btn btn-sm"
											disabled={isBusy}
											onClick={() => void run(() => install(step.port, latestRelease))}
										>
											Install {latestRelease.version}
										</button>
									)}
									<button
										type="button"
										className="btn btn-primary btn-sm"
										disabled={isBusy}
										onClick={() => void run(() => openUsb(step.port, 0))}
									>
										{isBusy && <span className="loading loading-spinner loading-xs" />}
										Try again
									</button>
								</Actions>
							</>
						) : step.kind === "firmware" ? (
							<FirmwareStep
								connection={step.connection}
								latestRelease={latestRelease}
								isBusy={isBusy}
								onInstall={(firmware) => void run(() => install(step.port, firmware))}
								onContinue={() => setStep({ kind: "network", connection: step.connection })}
							/>
						) : step.kind === "installing" ? (
							<>
								<p className="text-sm">Installing {step.release.version}.</p>
								<FlashProgressView progress={step.progress} />
							</>
						) : step.kind === "network" ? (
							<NetworkStep connection={step.connection} onCancel={startOver} onSubmit={apply} />
						) : step.kind === "applying" ? (
							<p className="flex items-center gap-2 text-sm" role="status">
								<span className="loading loading-spinner loading-sm" />
								{APPLYING_LABELS[step.state]}
							</p>
						) : (
							<>
								<div role="status" className="alert alert-success alert-soft text-sm">
									{step.name} is connected at {step.ip} and paired.
								</div>
								<Actions>
									<button type="button" className="btn btn-ghost btn-sm" onClick={startOver}>
										Add another
									</button>
									<Link to={`/devices/${step.deviceId}`} className="btn btn-primary btn-sm">
										Open the device
									</Link>
								</Actions>
							</>
						)}
						{error === null ? null : <ErrorAlert message={error} onClose={() => setError(null)} />}
					</PageSection>
				</PageColumn>
			</PageContent>
		</div>
	);
}

function Actions({ children }: { children: ReactNode }) {
	return <div className="flex flex-wrap justify-end gap-2">{children}</div>;
}

const UNAVAILABLE = "Requires Chrome or Edge on HTTPS or localhost";

function ConnectStep({ isBusy, onUsb, onBluetooth }: { isBusy: boolean; onUsb: () => void; onBluetooth: () => void }) {
	return (
		<>
			<p className="text-sm">
				Hold the Exit button on the CrowPanel for 2 seconds until it shows Setup. A CrowPanel without Wi-Fi starts in
				setup mode. Over USB, connect it with a USB-C cable, which also brings its firmware up to date, and installs it
				on a new one.
			</p>
			<Actions>
				<button
					type="button"
					className="btn btn-sm"
					disabled={isBusy || !isBluetoothAvailable()}
					title={isBluetoothAvailable() ? undefined : UNAVAILABLE}
					onClick={onBluetooth}
				>
					<Bluetooth className="size-4" />
					Connect over Bluetooth
				</button>
				<button
					type="button"
					className="btn btn-primary btn-sm"
					disabled={isBusy || !isSerialAvailable()}
					title={isSerialAvailable() ? undefined : UNAVAILABLE}
					onClick={onUsb}
				>
					{isBusy ? <span className="loading loading-spinner loading-xs" /> : <Usb className="size-4" />}
					Connect over USB
				</button>
			</Actions>
		</>
	);
}

// The firmware that the device runs, and the latest release when it runs another build. A device that runs the latest
// release skips this step.
function FirmwareStep({
	connection,
	latestRelease,
	isBusy,
	onInstall,
	onContinue,
}: {
	connection: SerialSetupConnection;
	latestRelease: FirmwareRelease | null | undefined;
	isBusy: boolean;
	onInstall: (release: FirmwareRelease) => void;
	onContinue: () => void;
}) {
	const canUpdate = latestRelease != null && latestRelease.appSha256 !== connection.firmware.appSha256;
	return (
		<>
			<p className="flex flex-wrap items-center gap-2 text-sm">
				<strong>{connection.name}</strong> runs {connection.firmware.version}.
			</p>
			{latestRelease === null && (
				<p className="text-sm text-base-content/70">No release is published to update it with.</p>
			)}
			{canUpdate && <p className="text-sm">{latestRelease.version} is the latest release.</p>}
			<Actions>
				<button
					type="button"
					className={`btn btn-sm ${canUpdate ? "btn-ghost" : "btn-primary"}`}
					disabled={isBusy}
					onClick={onContinue}
				>
					{canUpdate ? "Skip" : "Continue"}
				</button>
				{canUpdate && (
					<button
						type="button"
						className="btn btn-primary btn-sm"
						disabled={isBusy}
						onClick={() => onInstall(latestRelease)}
					>
						Install {latestRelease.version}
					</button>
				)}
			</Actions>
		</>
	);
}

function NetworkStep({
	connection,
	onCancel,
	onSubmit,
}: {
	connection: SetupConnection;
	onCancel: () => void;
	onSubmit: (connection: SetupConnection, event: FormEvent<HTMLFormElement>) => void;
}) {
	// NOTE: Without a URL to offer, such as on localhost before the first device, the one that the device saved is
	// offered.
	const serverUrl = readDeviceServerUrl() || connection.savedServerUrl;
	return (
		<form className="flex flex-col gap-3" onSubmit={(event) => onSubmit(connection, event)}>
			<p className="text-sm">
				Connected to <strong>{connection.name}</strong>.
			</p>
			<fieldset className="fieldset py-0">
				<legend className="fieldset-legend">Wi-Fi network</legend>
				<input name="ssid" className="input w-full" defaultValue={connection.savedSsid} maxLength={32} required />
			</fieldset>
			<fieldset className="fieldset py-0">
				<legend className="fieldset-legend">Password</legend>
				<input name="password" type="password" className="input w-full" maxLength={64} />
				<p className="label whitespace-normal">
					{connection.savedSsid === ""
						? "Leave it empty for an open network."
						: `Leave it empty to keep the password for ${connection.savedSsid}.`}
				</p>
			</fieldset>
			<fieldset className="fieldset py-0">
				<legend className="fieldset-legend">Server URL</legend>
				<input
					name="serverUrl"
					type="url"
					className="input w-full"
					placeholder="http://192.168.1.10:5183"
					defaultValue={serverUrl}
					maxLength={128}
					required
				/>
				<p className="label whitespace-normal">
					The server that the device shows its screen from. It cannot reach localhost, so use this computer's address on
					the network. The next device is offered the same URL.
				</p>
			</fieldset>
			<Actions>
				<button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
					Start over
				</button>
				<button type="submit" className="btn btn-primary btn-sm">
					Connect to Wi-Fi
				</button>
			</Actions>
		</form>
	);
}
