// The setup over Web Bluetooth, with the provisioning GATT service of the firmware.
// The UUIDs match firmware/main/provisioning.h.

import type { SetupConnection, SetupSettings, SetupStatus } from "./device-setup.ts";

function provisioningUuid(shortId: number): string {
	return `167d${shortId.toString(16).padStart(4, "0")}-54d0-40a8-a1ec-10888bb2fb57`;
}

const SERVICE_UUID = provisioningUuid(0x01);
const SSID_UUID = provisioningUuid(0x02);
const PASSWORD_UUID = provisioningUuid(0x03);
const SERVER_URL_UUID = provisioningUuid(0x04);
const COMMAND_UUID = provisioningUuid(0x05);
const STATUS_UUID = provisioningUuid(0x06);

const APPLY_TIMEOUT_MS = 60_000;

export function isBluetoothAvailable(): boolean {
	return typeof navigator !== "undefined" && "bluetooth" in navigator && window.isSecureContext;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function read(service: BluetoothRemoteGATTService, uuid: string): Promise<string> {
	const characteristic = await service.getCharacteristic(uuid);
	return decoder.decode(await characteristic.readValue());
}

async function write(service: BluetoothRemoteGATTService, uuid: string, value: string): Promise<void> {
	const characteristic = await service.getCharacteristic(uuid);
	await characteristic.writeValueWithResponse(encoder.encode(value));
}

// Shows the browser's picker of devices in setup mode, and connects to the one that the user chooses.
export async function connectBluetooth(): Promise<SetupConnection> {
	const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE_UUID] }] });
	if (device.gatt === undefined) {
		throw new Error("The device does not support GATT");
	}
	try {
		const server = await device.gatt.connect();
		const service = await server.getPrimaryService(SERVICE_UUID);
		const [savedSsid, savedServerUrl] = await Promise.all([read(service, SSID_UUID), read(service, SERVER_URL_UUID)]);
		return {
			name: device.name ?? "CrowPanel",
			savedSsid,
			savedServerUrl,
			apply: (settings, onStatus) => apply(service, settings, onStatus),
			close: async () => device.gatt?.disconnect(),
		};
	} catch (cause) {
		device.gatt.disconnect();
		throw cause;
	}
}

async function apply(
	service: BluetoothRemoteGATTService,
	settings: SetupSettings,
	onStatus: (status: SetupStatus) => void,
): Promise<SetupStatus> {
	const statusCharacteristic = await service.getCharacteristic(STATUS_UUID);
	const result = Promise.withResolvers<SetupStatus>();
	const handleStatus = () => {
		const value = statusCharacteristic.value;
		if (value === undefined) {
			return;
		}
		const status = JSON.parse(decoder.decode(value)) as SetupStatus;
		onStatus(status);
		if (status.state === "connected" || status.state === "failed") {
			result.resolve(status);
		}
	};
	statusCharacteristic.addEventListener("characteristicvaluechanged", handleStatus);
	const timeout = setTimeout(
		() => result.reject(new Error("Timed out waiting for the device to connect")),
		APPLY_TIMEOUT_MS,
	);

	try {
		await statusCharacteristic.startNotifications();
		await write(service, SSID_UUID, settings.ssid);
		if (settings.password !== undefined) {
			await write(service, PASSWORD_UUID, settings.password);
		}
		await write(service, SERVER_URL_UUID, settings.serverUrl);
		await write(service, COMMAND_UUID, "apply");
		return await result.promise;
	} finally {
		clearTimeout(timeout);
		statusCharacteristic.removeEventListener("characteristicvaluechanged", handleStatus);
	}
}
