import type { BitmapPixels } from "./bitmap.ts";
import { type Font, findGlyph } from "./fonts/font.ts";

export const CANVAS_WIDTH = 792;
export const CANVAS_HEIGHT = 272;
export const FRAME_SIZE = (CANVAS_WIDTH / 8) * CANVAS_HEIGHT;

export const DISPLAY_ORIENTATIONS = ["landscape", "portrait", "landscape-inverted", "portrait-inverted"] as const;
export type DisplayOrientation = (typeof DISPLAY_ORIENTATIONS)[number];

export function isPortraitOrientation(orientation: DisplayOrientation): boolean {
	return orientation === "portrait" || orientation === "portrait-inverted";
}

export function displaySize(orientation: DisplayOrientation = "landscape"): { width: number; height: number } {
	return isPortraitOrientation(orientation)
		? { width: CANVAS_HEIGHT, height: CANVAS_WIDTH }
		: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT };
}

export type Color = "black" | "white";
export type TextAlign = "left" | "center" | "right";

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

// A 1-bit image in reading orientation: rows from top to bottom, with the leftmost pixel in the most
// significant bit and white pixels set to 1.
export class Canvas {
	readonly buffer: Uint8Array<ArrayBuffer> = new Uint8Array(FRAME_SIZE).fill(0xff);
	readonly width: number;
	readonly height: number;
	private readonly bytesPerRow: number;
	// Pixels outside the rectangle are not drawn.
	clip: Rect;

	constructor(orientation?: DisplayOrientation) {
		const { width, height } = displaySize(orientation);
		this.width = width;
		this.height = height;
		this.bytesPerRow = width / 8;
		this.clip = { x: 0, y: 0, width, height };
	}

	setPixel(x: number, y: number, color: Color): void {
		const clip = this.clip;
		if (x < clip.x || x >= clip.x + clip.width || y < clip.y || y >= clip.y + clip.height) {
			return;
		}
		if (x < 0 || x >= this.width || y < 0 || y >= this.height) {
			return;
		}
		const index = y * this.bytesPerRow + (x >> 3);
		const mask = 0x80 >> (x & 7);
		const value = this.buffer[index] ?? 0;
		this.buffer[index] = color === "white" ? value | mask : value & ~mask;
	}

	isWhite(x: number, y: number): boolean {
		if (x < 0 || x >= this.width || y < 0 || y >= this.height) {
			return true;
		}
		const value = this.buffer[y * this.bytesPerRow + (x >> 3)] ?? 0;
		return (value & (0x80 >> (x & 7))) !== 0;
	}

	fillRect(x: number, y: number, width: number, height: number, color: Color): void {
		for (let row = y; row < y + height; row++) {
			for (let column = x; column < x + width; column++) {
				this.setPixel(column, row, color);
			}
		}
	}

	fillCircle(centerX: number, centerY: number, radius: number, color: Color): void {
		const radiusSquared = radius * radius + radius;
		for (let offsetY = -radius; offsetY <= radius; offsetY++) {
			for (let offsetX = -radius; offsetX <= radius; offsetX++) {
				if (offsetX * offsetX + offsetY * offsetY <= radiusSquared) {
					this.setPixel(centerX + offsetX, centerY + offsetY, color);
				}
			}
		}
	}

	drawLine(x0: number, y0: number, x1: number, y1: number, thickness: number, color: Color): void {
		const deltaX = Math.abs(x1 - x0);
		const deltaY = -Math.abs(y1 - y0);
		const stepX = x0 < x1 ? 1 : -1;
		const stepY = y0 < y1 ? 1 : -1;
		const radius = Math.floor(thickness / 2);
		let error = deltaX + deltaY;
		let x = x0;
		let y = y0;
		while (true) {
			if (thickness <= 1) {
				this.setPixel(x, y, color);
			} else {
				this.fillCircle(x, y, radius, color);
			}
			if (x === x1 && y === y1) {
				break;
			}
			const doubledError = 2 * error;
			if (doubledError >= deltaY) {
				error += deltaY;
				x += stepX;
			}
			if (doubledError <= deltaX) {
				error += deltaX;
				y += stepY;
			}
		}
	}

	// Draws the ink of the bitmap in the color with its top left at (x, y), leaving its other pixels as they are.
	// NOTE: The bits are read here rather than with bitmap.ts, which imports this file for the size of the canvas.
	drawBitmap(bitmap: BitmapPixels, x: number, y: number, color: Color): void {
		const bytesPerRow = Math.ceil(bitmap.width / 8);
		for (let row = 0; row < bitmap.height; row++) {
			for (let column = 0; column < bitmap.width; column++) {
				const value = bitmap.pixels[row * bytesPerRow + (column >> 3)] ?? 0;
				if (value & (0x80 >> (column & 7))) {
					this.setPixel(x + column, y + row, color);
				}
			}
		}
	}

	// Text is drawn with the glyphs present in the font, and other characters are skipped. `y` is the baseline.
	drawText(font: Font, x: number, y: number, text: string, align: TextAlign, color: Color): number {
		const width = measureText(font, text);
		let cursorX = align === "center" ? x - Math.floor(width / 2) : align === "right" ? x - width : x;
		for (const character of text) {
			const codepoint = character.codePointAt(0) ?? 0;
			const glyph = findGlyph(font, codepoint);
			if (glyph === undefined) {
				continue;
			}
			const { bitmap, offset, bytesPerRow, scale } = glyph;
			const left = cursorX + glyph.xOffset * scale;
			const top = y + glyph.yOffset * scale;
			for (let row = 0; row < glyph.height; row++) {
				for (let column = 0; column < glyph.width; column++) {
					const value = bitmap[offset + row * bytesPerRow + (column >> 3)] ?? 0;
					if (value & (0x80 >> (column & 7))) {
						this.fillRect(left + column * scale, top + row * scale, scale, scale, color);
					}
				}
			}
			cursorX += glyph.advance * scale;
		}
		return width;
	}
}

export function measureText(font: Font, text: string): number {
	let width = 0;
	for (const character of text) {
		const glyph = findGlyph(font, character.codePointAt(0) ?? 0);
		if (glyph !== undefined) {
			width += glyph.advance * glyph.scale;
		}
	}
	return width;
}

// Breaks the text into lines that fit in the width, at spaces where possible.
export function wrapText(font: Font, text: string, width: number): string[] {
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		let line = "";
		for (const word of paragraph.split(" ")) {
			const candidate = line === "" ? word : `${line} ${word}`;
			if (measureText(font, candidate) <= width) {
				line = candidate;
				continue;
			}
			if (line !== "") {
				lines.push(line);
			}
			line = "";
			for (const character of word) {
				if (measureText(font, line + character) > width && line !== "") {
					lines.push(line);
					line = "";
				}
				line += character;
			}
		}
		lines.push(line);
	}
	return lines;
}
