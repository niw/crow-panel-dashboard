// Netpbm's PBM format of 1-bit images, which an agent writes and reads as the files of a widget's images. P1 is text,
// with 1 for ink and 0 for paper, and P4 has the same pixels as bytes, as BitmapPixels has them.

import { type BitmapPixels, bitmapSize, createBitmap, isInk, isValidBitmapSize, setInk } from "./bitmap.ts";

// The image as P1, a row of digits on each line, which reads as the picture.
export function encodePbm(bitmap: BitmapPixels): string {
	const rows: string[] = [];
	for (let y = 0; y < bitmap.height; y++) {
		let row = "";
		for (let x = 0; x < bitmap.width; x++) {
			row += isInk(bitmap, x, y) ? "1" : "0";
		}
		rows.push(row);
	}
	return `P1\n${bitmap.width} ${bitmap.height}\n${rows.join("\n")}\n`;
}

const WHITESPACE = new Set([0x20, 0x09, 0x0a, 0x0b, 0x0c, 0x0d]);
const HASH = 0x23;
const ZERO = 0x30;
const ONE = 0x31;

// Reads the header and the pixels of the file, which skips the comments and the whitespace of the text.
class PbmReader {
	readonly #bytes: Uint8Array;
	#offset = 0;

	constructor(bytes: Uint8Array) {
		this.#bytes = bytes;
	}

	get offset(): number {
		return this.#offset;
	}

	#skipSpace(): void {
		while (this.#offset < this.#bytes.length) {
			const byte = this.#bytes[this.#offset] ?? 0;
			if (byte === HASH) {
				while (this.#offset < this.#bytes.length && this.#bytes[this.#offset] !== 0x0a) {
					this.#offset++;
				}
			} else if (WHITESPACE.has(byte)) {
				this.#offset++;
			} else {
				return;
			}
		}
	}

	token(): string {
		this.#skipSpace();
		const start = this.#offset;
		while (this.#offset < this.#bytes.length) {
			const byte = this.#bytes[this.#offset] ?? 0;
			if (WHITESPACE.has(byte) || byte === HASH) {
				break;
			}
			this.#offset++;
		}
		return new TextDecoder().decode(this.#bytes.subarray(start, this.#offset));
	}

	// The next digit of P1's pixels, which need no whitespace between them, or undefined at the end.
	digit(): number | undefined {
		this.#skipSpace();
		const byte = this.#bytes[this.#offset];
		if (byte === undefined) {
			return undefined;
		}
		this.#offset++;
		return byte;
	}
}

// The image in the P1 or P4 file, or why it cannot be read.
export function decodePbm(bytes: Uint8Array): BitmapPixels | string {
	const reader = new PbmReader(bytes);
	const magic = reader.token();
	if (magic !== "P1" && magic !== "P4") {
		return "it is not a PBM file, which starts with P1 or P4";
	}
	const width = Number(reader.token());
	const height = Number(reader.token());
	if (!isValidBitmapSize(width, height)) {
		return `its size ${width} x ${height} is not from 1 x 1 to the size of the screen`;
	}
	const bitmap = createBitmap(width, height);
	if (magic === "P4") {
		// NOTE: A single whitespace character separates the header from the pixels.
		const start = reader.offset + 1;
		const pixels = bytes.subarray(start, start + bitmapSize(width, height));
		if (pixels.length < bitmap.pixels.length) {
			return "it has fewer pixels than its size";
		}
		bitmap.pixels.set(pixels);
		return bitmap;
	}
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const digit = reader.digit();
			if (digit !== ZERO && digit !== ONE) {
				return digit === undefined ? "it has fewer pixels than its size" : "its pixels are not 0 or 1";
			}
			setInk(bitmap, x, y, digit === ONE);
		}
	}
	return bitmap;
}
