// A minimal PNG encoder for the 1-bit previews of a widget, which the agent reads to see what it drew.

import type { Canvas, Rect } from "../../shared/canvas.ts";

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
	let value = index;
	for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
	return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.length;
	}
	return bytes;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
	const body = concat([new TextEncoder().encode(type), data]);
	const framed = new Uint8Array(8 + data.length + 4);
	const view = new DataView(framed.buffer);
	view.setUint32(0, data.length);
	framed.set(body, 4);
	view.setUint32(4 + body.length, crc32(body));
	return framed;
}

// NOTE: CompressionStream's "deflate" is the zlib format that PNG takes.
async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
	return new Uint8Array(
		await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer(),
	);
}

// Encodes the part of the canvas in `rect` as a 1-bit grayscale PNG, where 1 is white as on the canvas.
export async function encodePng(canvas: Canvas, rect: Rect): Promise<Uint8Array<ArrayBuffer>> {
	const bytesPerRow = Math.ceil(rect.width / 8);
	const raw = new Uint8Array((bytesPerRow + 1) * rect.height);
	for (let row = 0; row < rect.height; row++) {
		// The filter type of each row is none, which is 0.
		const offset = row * (bytesPerRow + 1);
		for (let column = 0; column < rect.width; column++) {
			if (canvas.isWhite(rect.x + column, rect.y + row)) {
				const index = offset + 1 + (column >> 3);
				raw[index] = (raw[index] ?? 0) | (0x80 >> (column & 7));
			}
		}
	}
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, rect.width);
	view.setUint32(4, rect.height);
	// Bit depth 1, grayscale, and the default compression, filter, and interlace.
	header.set([1, 0, 0, 0, 0], 8);
	return concat([
		Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
		chunk("IHDR", header),
		chunk("IDAT", await deflate(raw)),
		chunk("IEND", new Uint8Array()),
	]);
}
