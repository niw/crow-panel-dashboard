// Writes images to a CrowPanel's flash over USB with esptool-js, as idf.py flash does.

import { ESPLoader, Transport } from "esptool-js";

export interface FlashImage {
	name: string;
	address: number;
	data: Uint8Array;
}

export type FlashProgress = { step: "connecting" } | { step: "writing"; percent: number } | { step: "restarting" };

// The baud rate that idf.py flashes at, which the CH340 of the CrowPanel takes.
const FLASH_BAUD_RATE = 460800;

// Writes the images and restarts the device into them. With `deviceId`, it writes only to that device.
export async function flash(
	port: SerialPort,
	images: FlashImage[],
	onProgress: (progress: FlashProgress) => void,
	{ deviceId }: { deviceId?: string } = {},
): Promise<void> {
	onProgress({ step: "connecting" });
	const transport = new Transport(port, false);
	const loader = new ESPLoader({ transport, baudrate: FLASH_BAUD_RATE, enableTracing: false });
	try {
		try {
			await loader.main();
		} catch (cause) {
			throw new Error(
				`Could not talk to the device: ${cause instanceof Error ? cause.message : String(cause)}. Hold its BOOT button while pressing RESET, and try again.`,
			);
		}
		if (loader.chip.CHIP_NAME !== "ESP32-S3") {
			throw new Error(`The device is an ${loader.chip.CHIP_NAME}, not the ESP32-S3 of a CrowPanel.`);
		}
		// NOTE: A device's ID is its Wi-Fi MAC address, which is the base MAC address in its eFuses.
		if (deviceId !== undefined) {
			const connectedId = (await loader.chip.readMac(loader)).replaceAll(":", "").toLowerCase();
			if (connectedId !== deviceId) {
				throw new Error(`The connected device is ${connectedId}, not ${deviceId}. Connect that device, and try again.`);
			}
		}
		const total = images.reduce((sum, image) => sum + image.data.length, 0);
		let done = 0;
		onProgress({ step: "writing", percent: 0 });
		await loader.writeFlash({
			fileArray: images.map((image) => ({ data: image.data, address: image.address })),
			flashMode: "keep",
			flashFreq: "keep",
			flashSize: "keep",
			eraseAll: false,
			compress: true,
			// NOTE: The sizes that esptool-js reports are of the compressed image, so each image counts by its share.
			reportProgress: (index, written, size) => {
				const length = images[index]?.data.length ?? 0;
				const current = size === 0 ? length : (written / size) * length;
				onProgress({ step: "writing", percent: Math.floor(((done + current) / total) * 100) });
				if (written === size) done += length;
			},
		});
		onProgress({ step: "restarting" });
		await loader.after("hard_reset");
	} finally {
		await transport.disconnect().catch(() => undefined);
	}
}

// Where an image of an ESP-IDF build goes in the flash, by its name: the bootloader, the partition table, an image
// that merges them with the app, or the app.
export function defaultOffset(fileName: string): number {
	const name = fileName.toLowerCase();
	if (name.includes("bootloader") || name.includes("merged")) return 0x0;
	if (name.includes("partition")) return 0x8000;
	return 0x10000;
}

export function formatOffset(offset: number): string {
	return `0x${offset.toString(16)}`;
}

// An offset such as 0x10000 or 65536 in the flash of `flashSize` bytes, or undefined when it is not one.
export function parseOffset(text: string, flashSize: number): number | undefined {
	const trimmed = text.trim();
	if (!/^(0x[0-9a-f]+|[0-9]+)$/i.test(trimmed)) return undefined;
	const offset = Number(trimmed);
	return Number.isSafeInteger(offset) && offset < flashSize ? offset : undefined;
}
