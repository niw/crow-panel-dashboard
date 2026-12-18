#pragma once

#include <stdbool.h>
#include <stdint.h>

typedef struct {
    uint8_t index;
    uint8_t fallback_scale;
} font_t;

typedef struct {
    uint32_t block_start;
    uint32_t block_end;
    uint8_t index_in_block;
    uint8_t ascent;
    uint8_t advance;
    uint8_t scale;
} text_glyph_t;

typedef struct {
    const uint8_t *pixels;
    int width;
    int height;
    int x_offset;
    int y_offset;
} glyph_bitmap_t;

int font_cap_height(const font_t *font);
int font_line_height(const font_t *font);
bool font_find_glyph(const font_t *font, uint32_t codepoint, text_glyph_t *glyph);
bool font_glyph_bitmap(const text_glyph_t *glyph, glyph_bitmap_t *bitmap);

extern const font_t font_clock;
extern const font_t font_large;
extern const font_t font_medium;
extern const font_t font_small;
extern const font_t font_tiny;
