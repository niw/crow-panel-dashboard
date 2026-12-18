// Setting a device up when it is added, over USB (serial-setup.ts) or over Bluetooth (bluetooth.ts), which send the
// same settings and report the same status: the firmware takes them in its setup mode either way (see
// firmware/main/provisioning.h).

export type SetupRoute = "usb" | "bluetooth";

export interface SetupStatus {
	state: "waiting" | "connecting" | "connected" | "failed";
	ip: string;
	deviceId: string;
}

export interface SetupSettings {
	ssid: string;
	// Undefined keeps the password that the device saved.
	password: string | undefined;
	serverUrl: string;
}

// A device in setup mode, connected over either route.
export interface SetupConnection {
	readonly name: string;
	// The network and the server URL that the device saved.
	readonly savedSsid: string;
	readonly savedServerUrl: string;
	// Sends the settings and resolves with the status once the device connects to Wi-Fi or fails to.
	apply(settings: SetupSettings, onStatus: (status: SetupStatus) => void): Promise<SetupStatus>;
	close(): Promise<void>;
}

// Whether the error is that the user closed the browser's picker, which is not worth showing.
export function isCancelled(cause: unknown): boolean {
	return cause instanceof DOMException && cause.name === "NotFoundError";
}
