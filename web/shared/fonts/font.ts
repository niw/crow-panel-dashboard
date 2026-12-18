export interface Font {
	ascent: number;
	descent: number;
	capHeight: number;
	glyphs: ReadonlyMap<number, number>;
	glyphsPerBlock: number;
	advancesOffset: number;
	directoryOffset: number;
	data: DataView;
	bitmap: Uint8Array;
	fallback?: { font: Font; scale: number };
}

interface TextGlyph {
	bitmap: Uint8Array;
	offset: number;
	width: number;
	height: number;
	xOffset: number;
	yOffset: number;
	advance: number;
	bytesPerRow: number;
	scale: number;
}

const FONT_COUNT = 5;
const BODY_FONT_COUNT = 3;
const HEADER_SIZE = 4;
const FONT_RECORD_SIZE = 12;
const GLYPH_RECORD_SIZE = 6;
const CODEPOINTS_OFFSET = HEADER_SIZE + FONT_COUNT * FONT_RECORD_SIZE;

// Uses the same glyph data as the firmware. See tools/generate_font.py for the format.
export async function decodeFontFamily(encoded: string): Promise<(index: number, fallback?: Font["fallback"]) => Font> {
	const binary = atob(encoded);
	const compressed = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) {
		compressed[index] = binary.charCodeAt(index);
	}
	const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate"));
	const buffer = await new Response(stream).arrayBuffer();
	const data = new DataView(buffer);
	const bitmap = new Uint8Array(buffer);
	const body = readCodepoints(data, CODEPOINTS_OFFSET, data.getUint16(0, true));
	const display = readCodepoints(data, CODEPOINTS_OFFSET + 4 * body.size, data.getUint16(2, true));
	return (index, fallback) => {
		const record = HEADER_SIZE + index * FONT_RECORD_SIZE;
		return {
			ascent: data.getUint8(record),
			descent: data.getUint8(record + 1),
			capHeight: data.getUint8(record + 2),
			glyphs: index < BODY_FONT_COUNT ? body : display,
			glyphsPerBlock: data.getUint8(record + 3),
			advancesOffset: data.getUint32(record + 4, true),
			directoryOffset: data.getUint32(record + 8, true),
			data,
			bitmap,
			fallback,
		};
	};
}

function readCodepoints(data: DataView, offset: number, count: number): Map<number, number> {
	const codes = new Map<number, number>();
	for (let index = 0; index < count; index++) {
		codes.set(data.getUint32(offset + 4 * index, true), index);
	}
	return codes;
}

export function findGlyph(font: Font, codepoint: number): TextGlyph | undefined {
	let index = font.glyphs.get(codepoint);
	let scale = 1;
	if (index === undefined && font.fallback !== undefined) {
		scale = font.fallback.scale;
		font = font.fallback.font;
		index = font.glyphs.get(codepoint);
	}
	if (index === undefined) {
		return undefined;
	}
	const { data, bitmap, glyphsPerBlock } = font;
	const directoryEntry = font.directoryOffset + 4 * Math.floor(index / glyphsPerBlock);
	const block = data.getUint32(directoryEntry, true);
	const record = block + (index % glyphsPerBlock) * GLYPH_RECORD_SIZE;
	const width = data.getUint8(record + 2);
	return {
		bitmap,
		offset: block + data.getUint16(record, true),
		width,
		height: data.getUint8(record + 3),
		xOffset: data.getInt8(record + 4),
		yOffset: data.getUint8(record + 5) - font.ascent,
		advance: data.getUint8(font.advancesOffset + index),
		bytesPerRow: (width + 7) >> 3,
		scale,
	};
}

export function capHeight(font: Font): number {
	return font.capHeight;
}

export function lineHeight(font: Font): number {
	return font.ascent + font.descent;
}
