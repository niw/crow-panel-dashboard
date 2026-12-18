// A 1-bit image that widgets draw with draw.image: rows from top to bottom, each padded to whole bytes, where the
// most significant bit is the leftmost pixel and bits set to 1 are ink. The API and the screen carry its pixels in
// base64.

import { CANVAS_HEIGHT, CANVAS_WIDTH } from "./canvas.ts";

export const BITMAP_ID_PATTERN = /^[0-9a-f-]{36}$/;

export interface BitmapPixels {
	width: number;
	height: number;
	pixels: Uint8Array;
}

// Finds the pixels of an image by its ID, or returns undefined when there is none.
export type BitmapLookup = (id: string) => BitmapPixels | undefined;

export function bytesPerRow(width: number): number {
	return Math.ceil(width / 8);
}

export function bitmapSize(width: number, height: number): number {
	return bytesPerRow(width) * height;
}

export function isValidBitmapSize(width: number, height: number): boolean {
	return (
		Number.isInteger(width) &&
		Number.isInteger(height) &&
		width >= 1 &&
		height >= 1 &&
		Math.max(width, height) <= CANVAS_WIDTH &&
		Math.min(width, height) <= CANVAS_HEIGHT
	);
}

// Fits an image into the display in either orientation while keeping its proportions.
export function fitBitmapSize(width: number, height: number): { width: number; height: number } {
	const scale = Math.min(1, CANVAS_WIDTH / Math.max(width, height), CANVAS_HEIGHT / Math.min(width, height));
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function createBitmap(width: number, height: number): BitmapPixels {
	return { width, height, pixels: new Uint8Array(bitmapSize(width, height)) };
}

export function isInk(bitmap: BitmapPixels, x: number, y: number): boolean {
	if (x < 0 || x >= bitmap.width || y < 0 || y >= bitmap.height) {
		return false;
	}
	const value = bitmap.pixels[y * bytesPerRow(bitmap.width) + (x >> 3)] ?? 0;
	return (value & (0x80 >> (x & 7))) !== 0;
}

export function setInk(bitmap: BitmapPixels, x: number, y: number, isInked: boolean): void {
	if (x < 0 || x >= bitmap.width || y < 0 || y >= bitmap.height) {
		return;
	}
	const index = y * bytesPerRow(bitmap.width) + (x >> 3);
	const mask = 0x80 >> (x & 7);
	const value = bitmap.pixels[index] ?? 0;
	bitmap.pixels[index] = isInked ? value | mask : value & ~mask;
}

// A copy of the bitmap at another size, keeping the pixels at the top left.
export function resizeBitmap(bitmap: BitmapPixels, width: number, height: number): BitmapPixels {
	const resized = createBitmap(width, height);
	for (let y = 0; y < Math.min(height, bitmap.height); y++) {
		for (let x = 0; x < Math.min(width, bitmap.width); x++) {
			setInk(resized, x, y, isInk(bitmap, x, y));
		}
	}
	return resized;
}

export function encodeBase64(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
}

// Decodes the base64, or returns null when it is invalid.
export function decodeBase64(text: string): Uint8Array<ArrayBuffer> | null {
	try {
		const binary = atob(text);
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index++) {
			bytes[index] = binary.charCodeAt(index);
		}
		return bytes;
	} catch {
		return null;
	}
}
