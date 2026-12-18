#include "font.h"

#include "esp_heap_caps.h"
#include "miniz.h"

// See tools/generate_font.py for the shared font format.
#define FONT_COUNT 5
#define BODY_FONT_COUNT 3
#define HEADER_SIZE 4
#define FONT_RECORD_SIZE 12
#define GLYPH_RECORD_SIZE 6
#define CODEPOINTS_OFFSET (HEADER_SIZE + FONT_COUNT * FONT_RECORD_SIZE)
#define MAX_BLOCK_SIZE 16384
#define BITMAP_CACHE_SIZE 4

extern const uint8_t font_data[] asm("_binary_dashboard_font_bin_start");

const font_t font_tiny = {.index = 0};
const font_t font_small = {.index = 1};
const font_t font_medium = {.index = 2};
const font_t font_large = {.index = 3, .fallback_scale = 3};
const font_t font_clock = {.index = 4, .fallback_scale = 5};

// Only the drawing task uses the cache. Measurement reads the advances without decompressing bitmaps.
typedef struct {
    uint32_t key;
    size_t length;
    uint8_t data[MAX_BLOCK_SIZE];
} bitmap_block_t;

typedef struct {
    tinfl_decompressor inflater;
    bitmap_block_t blocks[BITMAP_CACHE_SIZE];
    unsigned next_block;
} bitmap_cache_t;

static bitmap_cache_t *bitmap_cache;

static const uint8_t *font_record(const font_t *font)
{
    return font_data + HEADER_SIZE + font->index * FONT_RECORD_SIZE;
}

int font_cap_height(const font_t *font)
{
    return font_record(font)[2];
}

int font_line_height(const font_t *font)
{
    const uint8_t *record = font_record(font);
    return record[0] + record[1];
}

static unsigned read_u16(const uint8_t *bytes)
{
    return bytes[0] | (bytes[1] << 8);
}

static uint32_t read_u32(const uint8_t *bytes)
{
    return read_u16(bytes) | ((uint32_t)read_u16(bytes + 2) << 16);
}

static bool find_in_font(const font_t *font, uint32_t codepoint, text_glyph_t *glyph)
{
    const uint8_t *codepoints = font_data + CODEPOINTS_OFFSET;
    unsigned count = read_u16(font_data);
    if (font->index >= BODY_FONT_COUNT) {
        codepoints += 4 * count;
        count = read_u16(font_data + 2);
    }
    unsigned first = 0;
    unsigned end = count;
    while (first < end) {
        unsigned index = first + (end - first) / 2;
        uint32_t candidate = read_u32(codepoints + 4 * index);
        if (candidate == codepoint) {
            const uint8_t *record = font_record(font);
            unsigned glyphs_per_block = record[3];
            const uint8_t *advances = font_data + read_u32(record + 4);
            const uint8_t *block = font_data + read_u32(record + 8) + 4 * (index / glyphs_per_block);
            *glyph = (text_glyph_t){.block_start = read_u32(block), .block_end = read_u32(block + 4),
                                   .index_in_block = index % glyphs_per_block, .ascent = record[0],
                                   .advance = advances[index], .scale = 1};
            return true;
        }
        if (candidate < codepoint) {
            first = index + 1;
        } else {
            end = index;
        }
    }
    return false;
}

bool font_find_glyph(const font_t *font, uint32_t codepoint, text_glyph_t *glyph)
{
    if (find_in_font(font, codepoint, glyph)) {
        return true;
    }
    if (font->fallback_scale != 0 && find_in_font(&font_medium, codepoint, glyph)) {
        glyph->scale = font->fallback_scale;
        return true;
    }
    return false;
}

static bitmap_block_t *load_block(const text_glyph_t *glyph)
{
    if (bitmap_cache == NULL) {
        bitmap_cache = heap_caps_calloc(1, sizeof(*bitmap_cache), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
        if (bitmap_cache == NULL) {
            return NULL;
        }
    }
    for (unsigned index = 0; index < BITMAP_CACHE_SIZE; index++) {
        bitmap_block_t *block = &bitmap_cache->blocks[index];
        if (block->key == glyph->block_start) {
            return block;
        }
    }

    bitmap_block_t *block = &bitmap_cache->blocks[bitmap_cache->next_block];
    bitmap_cache->next_block = (bitmap_cache->next_block + 1) % BITMAP_CACHE_SIZE;
    block->key = 0;
    block->length = sizeof(block->data);
    size_t input_size = glyph->block_end - glyph->block_start;
    tinfl_init(&bitmap_cache->inflater);
    tinfl_status status = tinfl_decompress(&bitmap_cache->inflater, font_data + glyph->block_start, &input_size,
                                           block->data, block->data, &block->length,
                                           TINFL_FLAG_PARSE_ZLIB_HEADER | TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF);
    if (status != TINFL_STATUS_DONE) {
        return NULL;
    }
    block->key = glyph->block_start;
    return block;
}

bool font_glyph_bitmap(const text_glyph_t *glyph, glyph_bitmap_t *bitmap)
{
    const bitmap_block_t *block = load_block(glyph);
    unsigned record_offset = glyph->index_in_block * GLYPH_RECORD_SIZE;
    if (block == NULL || record_offset + GLYPH_RECORD_SIZE > block->length) {
        return false;
    }
    const uint8_t *record = block->data + record_offset;
    unsigned pixel_offset = read_u16(record);
    int width = record[2];
    int height = record[3];
    if (pixel_offset + ((width + 7) / 8) * height > block->length) {
        return false;
    }
    *bitmap = (glyph_bitmap_t){.pixels = block->data + pixel_offset, .width = width, .height = height,
                               .x_offset = (int8_t)record[4], .y_offset = (int)record[5] - glyph->ascent};
    return true;
}
