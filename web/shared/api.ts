import type { DeviceConfig } from "./config.ts";
import type { WidgetDefinition } from "./widget-definition.ts";

export const DEVICE_ID_PATTERN = /^[0-9a-f]{12}$/;
export const MAX_DEVICE_NAME_LENGTH = 32;

export interface Device {
	// Wi-Fi MAC address of the device in lowercase hex.
	id: string;
	name: string;
	config: DeviceConfig;
	// When the device last fetched its frame, or 0 before it does.
	lastSeenAt: number;
	// When the device should fetch its frame next, or 0 before it fetches one.
	nextFetchAt: number;
	// The server URL that the device was set up with, as it last fetched its screen, or null before it does.
	serverUrl: string | null;
	// The firmware that the device runs, as it last fetched its screen, or null before it tells.
	firmware: DeviceFirmware | null;
	createdAt: number;
}

export interface DeviceFirmware {
	version: string;
	// The SHA-256 of the app's ELF, which names the build as FirmwareRelease.appSha256 does.
	appSha256: string;
}

export const FIRMWARE_SHA256_PATTERN = /^[0-9a-f]{64}$/;

// A device counts as online until its next fetch is this late.
export const DEVICE_ONLINE_GRACE_MS = 30_000;

// One page of a list, counting pages from 1.
export interface Page<Item> {
	items: Item[];
	page: number;
	pageSize: number;
	totalCount: number;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

// Whether a device fetched its frame on time, and the order of devices by name or by when they last fetched it.
// The first value of each is the default, which a URL leaves out.
export const DEVICE_STATUS_FILTERS = ["all", "online", "offline"] as const;
export type DeviceStatusFilter = (typeof DEVICE_STATUS_FILTERS)[number];
export const DEVICE_SORTS = ["name", "seen"] as const;
export type DeviceSort = (typeof DEVICE_SORTS)[number];

export interface DeviceUpdate {
	name?: string;
	config?: DeviceConfig;
}

// Headers of the frame response for the device.
export const REFRESH_AFTER_HEADER = "X-Refresh-After";
export const DEVICE_NAME_HEADER = "X-Device-Name";
// The firmware that the device runs, which it sends with each fetch of its screen.
export const FIRMWARE_VERSION_HEADER = "X-Firmware-Version";
export const FIRMWARE_SHA256_HEADER = "X-Firmware-Sha256";

// A widget written as a Lua script.
export interface Widget {
	id: string;
	name: string;
	script: string;
	// The parameters and the data that the script declares in its `widget` table.
	definition: WidgetDefinition;
	// When the widget was created and last changed.
	createdAt: number;
	updatedAt: number;
	// The widget's own images, such as its icons, by name, which its script draws as images.<name>.
	images: Bitmap[];
}

export interface WidgetUpdate {
	name?: string;
	script?: string;
	// Read from the script's `widget` table, which the web app does when it saves the script.
	definition?: WidgetDefinition;
}

export const MAX_WIDGET_NAME_LENGTH = 40;
// NOTE: The screen with every slot's script has to fit in the 256 KB that the device reads.
export const MAX_SCRIPT_LENGTH = 32 * 1024;

// The order of widgets by when they were last changed or by name. The first is the default.
export const WIDGET_SORTS = ["updated", "name"] as const;
export type WidgetSort = (typeof WIDGET_SORTS)[number];

// A 1-bit image that widgets draw, with its pixels in base64. See bitmap.ts.
export interface Bitmap {
	id: string;
	name: string;
	width: number;
	height: number;
	data: string;
	createdAt: number;
	updatedAt: number;
}

export interface BitmapUpdate {
	name?: string;
	// The size and the pixels change together.
	width?: number;
	height?: number;
	data?: string;
}

export const MAX_BITMAP_NAME_LENGTH = 40;

// The name of a widget's image, which the script uses as a key of `images`.
export const WIDGET_IMAGE_NAME_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
export const MAX_WIDGET_IMAGES = 16;

// The order of images by when they were last changed or by name. The first is the default.
export const BITMAP_SORTS = ["updated", "name"] as const;
export type BitmapSort = (typeof BITMAP_SORTS)[number];

// A build of the firmware that the web app writes to devices over USB, which `npm run release:firmware` publishes.
export interface FirmwareRelease {
	id: string;
	version: string;
	// The SHA-256 of the app's ELF, which ESP-IDF puts in the app's image, and which names the build.
	appSha256: string;
	notes: string;
	// The images to write, in the order of their offsets.
	parts: FirmwarePart[];
	createdAt: number;
}

// An image of a release, which the web app writes at its offset in flash.
export interface FirmwarePart {
	name: string;
	offset: number;
	size: number;
	sha256: string;
}

// What the script that publishes a release sends as the "manifest" field, with each part as a file field of its name.
export interface FirmwareManifest {
	version: string;
	appSha256: string;
	notes?: string;
	parts: { name: string; offset: number }[];
}

// The order of releases by when they were published or by version. The first is the default.
export const FIRMWARE_SORTS = ["published", "version"] as const;
export type FirmwareSort = (typeof FIRMWARE_SORTS)[number];

export const FIRMWARE_PART_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
export const MAX_FIRMWARE_VERSION_LENGTH = 64;
export const MAX_FIRMWARE_NOTES_LENGTH = 2000;
// The flash of the device.
export const FIRMWARE_FLASH_SIZE = 8 * 1024 * 1024;
