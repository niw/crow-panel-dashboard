#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["Pillow==13.0.0", "fonttools==4.68.0"]
# ///
"""Generate dashboard bitmaps from a TrueType font with Japanese and Latin glyphs.

    generate_font.py NotoSansJP.ttf > web/shared/fonts/font-noto-sans-jp.json
    generate_font.py web/shared/fonts/font-noto-sans-jp.json --firmware dashboard_font.bin

The JSON wraps the shared binary data in a base64-encoded zlib stream. All integers
are little-endian. The header starts with two uint16 counts for the body and display
code point sets. It then has one record per font size with ascent, descent, cap
height and glyphs per block as bytes, followed by uint32 offsets to the advances
and block directory. Next come the two sorted uint32 code point sets. Each advance
is one byte. The block directory contains absolute uint32 offsets, including one
past the last block. Each block starts with a six-byte record per glyph, containing
a uint16 bitmap offset, width, height, signed x offset, and top relative to ascent.
Bitmap rows are byte-padded and store the leftmost pixel in the most significant bit.
The firmware copies the header and indices, and independently compresses each block.
"""

import argparse
import base64
import json
from pathlib import Path
import struct
import zlib

# Pixel size, weight, and glyphs per block in Lua font order.
SIZES = ((16, 500, 128), (22, 500, 128), (30, 600, 128), (80, 600, 8), (152, 700, 4))
BODY_SIZE_COUNT = 3
MAX_BLOCK_BYTES = 16384
HEADER_SIZE = 4
FONT_RECORD = struct.Struct("<BBBBII")
GLYPH_RECORD = struct.Struct("<HBBbB")
DISPLAY_CODEPOINTS = set(range(0x20, 0x7F)) | {0xB0}
EXTRA_KANJI = {0x9AD9, 0x20BB7}  # 髙 and 𠮷 are common name variants outside JIS X 0208.


def body_codepoints():
    codepoints = DISPLAY_CODEPOINTS | set(range(0xA0, 0x100)) | set(range(0xFF61, 0xFFA0)) | EXTRA_KANJI
    for row in range(0xA1, 0xFF):
        for column in range(0xA1, 0xFF):
            try:
                codepoints.add(ord(bytes((row, column)).decode("euc_jp")))
            except UnicodeDecodeError:
                continue
    return codepoints


def rasterize(font, character):
    from PIL import Image, ImageDraw

    left, top, right, bottom = font.getbbox(character, anchor="ls")
    bitmap = b""
    width = height = 0
    if right > left and bottom > top:
        gray = Image.new("L", (right - left, bottom - top))
        ImageDraw.Draw(gray).text((-left, -top), character, font=font, fill=255, anchor="ls")
        ink = gray.point(lambda value: 255 if value >= 128 else 0, mode="1")
        bounds = ink.getbbox()
        if bounds is not None:
            ink = ink.crop(bounds)
            left += bounds[0]
            top += bounds[1]
            width, height = ink.size
            bitmap = ink.tobytes()
    return width, height, left, top, round(font.getlength(character)), bitmap


def render_size(source, size, weight, codepoints, glyphs_per_block):
    from PIL import ImageFont

    font = ImageFont.truetype(source, size)
    font.set_variation_by_axes([weight])
    ascent, descent = font.getmetrics()
    glyphs = {code: rasterize(font, chr(code)) for code in codepoints}
    cap_height = -glyphs[ord("0")][3]
    digit_width = max(glyphs[code][4] for code in range(0x30, 0x3A))
    advances = bytearray()
    blocks = []
    for first in range(0, len(codepoints), glyphs_per_block):
        codes = codepoints[first:first + glyphs_per_block]
        records = bytearray()
        bitmaps = bytearray()
        for code in codes:
            width, height, left, top, advance, bitmap = glyphs[code]
            if 0x30 <= code <= 0x39:
                left += (digit_width - advance) // 2
                advance = digit_width
            offset = len(codes) * GLYPH_RECORD.size + len(bitmaps)
            records.extend(GLYPH_RECORD.pack(offset, width, height, left, top + ascent))
            bitmaps.extend(bitmap)
            advances.append(advance)
        block = records + bitmaps
        if len(block) > MAX_BLOCK_BYTES:
            raise ValueError(f"A bitmap block at {size}px exceeds {MAX_BLOCK_BYTES} bytes")
        blocks.append(block)
    return (ascent, descent, cap_height, glyphs_per_block), advances, blocks


def append_codepoints(data, codepoints):
    for codepoint in codepoints:
        data.extend(struct.pack("<I", codepoint))


def pack_fonts(source):
    from fontTools.ttLib import TTFont

    with TTFont(source, lazy=True) as font:
        cmap = font.getBestCmap()
    display = sorted(DISPLAY_CODEPOINTS)
    if not DISPLAY_CODEPOINTS <= cmap.keys():
        raise ValueError("The font is missing printable ASCII or the degree sign")
    requested = body_codepoints()
    missing = sorted(requested - cmap.keys())
    if missing:
        import sys
        print("Unavailable code points: " + ", ".join(f"U+{code:04X}" for code in missing), file=sys.stderr)
    body = sorted(requested & cmap.keys())
    data = bytearray(struct.pack("<HH", len(body), len(display)))
    data.extend(bytes(FONT_RECORD.size * len(SIZES)))
    append_codepoints(data, body)
    append_codepoints(data, display)

    sizes = []
    for index, (size, weight, glyphs_per_block) in enumerate(SIZES):
        codepoints = body if index < BODY_SIZE_COUNT else display
        metrics, advances, blocks = render_size(source, size, weight, codepoints, glyphs_per_block)
        advance_offset = len(data)
        data.extend(advances)
        directory = len(data)
        data.extend(bytes(4 * (len(blocks) + 1)))
        FONT_RECORD.pack_into(data, HEADER_SIZE + index * FONT_RECORD.size, *metrics, advance_offset, directory)
        sizes.append((directory, blocks))
    for directory, blocks in sizes:
        for block_index, block in enumerate(blocks):
            struct.pack_into("<I", data, directory + 4 * block_index, len(data))
            data.extend(block)
        struct.pack_into("<I", data, directory + 4 * len(blocks), len(data))
    return data


def pack_firmware(data):
    body_count, display_count = struct.unpack_from("<HH", data)
    directories = []
    for index in range(len(SIZES)):
        _, _, _, glyphs_per_block, _, directory = FONT_RECORD.unpack_from(data, HEADER_SIZE + index * FONT_RECORD.size)
        count = body_count if index < BODY_SIZE_COUNT else display_count
        block_count = (count + glyphs_per_block - 1) // glyphs_per_block
        directories.append((directory, struct.unpack_from(f"<{block_count + 1}I", data, directory)))

    output = bytearray(data[:directories[0][1][0]])
    for directory, offsets in directories:
        for index, (first, end) in enumerate(zip(offsets, offsets[1:])):
            struct.pack_into("<I", output, directory + 4 * index, len(output))
            output.extend(zlib.compress(data[first:end], 9))
        struct.pack_into("<I", output, directory + 4 * (len(offsets) - 1), len(output))
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--firmware", type=Path, metavar="OUTPUT", help="pack firmware blocks from the generated JSON")
    args = parser.parse_args()
    if args.firmware is not None:
        compressed = base64.b64decode(json.loads(args.source.read_text()), validate=True)
        args.firmware.write_bytes(pack_firmware(zlib.decompress(compressed)))
    else:
        print(json.dumps(base64.b64encode(zlib.compress(pack_fonts(args.source), 9)).decode("ascii")))


if __name__ == "__main__":
    main()
