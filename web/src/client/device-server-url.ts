import { localStorageKey, readLocalStorage, writeLocalStorage } from "./local-storage.ts";

declare module "./local-storage.ts" {
	interface LocalStorageKeys {
		"add-device:server-url": true;
	}
}

// The server URL that the last device was added with, which the next one is offered.
const SERVER_URL_KEY = localStorageKey("add-device:server-url");

// The server URL to offer a device that is added before any other in this browser.
// NOTE: A device cannot reach a server on localhost, so local development needs the computer's LAN address,
// which VITE_DEVICE_SERVER_URL provides.
function defaultServerUrl(): string {
	const configured = import.meta.env.VITE_DEVICE_SERVER_URL;
	if (typeof configured === "string" && configured !== "") {
		return configured;
	}
	const { hostname, origin } = window.location;
	return hostname === "localhost" || hostname === "127.0.0.1" ? "" : origin;
}

// The server URL to offer a device that is added, or an empty string when there is none to offer.
export function readDeviceServerUrl(): string {
	return readLocalStorage(SERVER_URL_KEY) ?? defaultServerUrl();
}

export function rememberDeviceServerUrl(serverUrl: string): void {
	writeLocalStorage(SERVER_URL_KEY, serverUrl);
}
