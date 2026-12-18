#include "canvas.h"

#include <stdlib.h>
#include <string.h>

void canvas_fill(canvas_t *canvas, color_t color)
{
    memset(canvas->buffer, color == COLOR_WHITE ? 0xFF : 0x00, sizeof(canvas->buffer));
}

void canvas_set_clip(canvas_t *canvas, int x, int y, int width, int height)
{
    canvas->has_clip = true;
    canvas->clip_x = x;
    canvas->clip_y = y;
    canvas->clip_width = width;
    canvas->clip_height = height;
}

void canvas_clear_clip(canvas_t *canvas)
{
    canvas->has_clip = false;
}

void canvas_set_pixel(canvas_t *canvas, int x, int y, color_t color)
{
    if (x < 0 || x >= canvas_width(canvas->rotation) || y < 0 || y >= canvas_height(canvas->rotation)) {
        return;
    }
    if (canvas->has_clip && (x < canvas->clip_x || x >= canvas->clip_x + canvas->clip_width || y < canvas->clip_y ||
                             y >= canvas->clip_y + canvas->clip_height)) {
        return;
    }
    // Counter-rotate pixels so they read upright when the device is turned.
    int logical_x = x;
    switch (canvas->rotation) {
    case CANVAS_ROTATION_90:
        x = y;
        y = CANVAS_HEIGHT - 1 - logical_x;
        break;
    case CANVAS_ROTATION_180:
        x = CANVAS_WIDTH - 1 - x;
        y = CANVAS_HEIGHT - 1 - y;
        break;
    case CANVAS_ROTATION_270:
        x = CANVAS_WIDTH - 1 - y;
        y = logical_x;
        break;
    case CANVAS_ROTATION_0:
        break;
    }
    uint8_t *byte = &canvas->buffer[y * CANVAS_BYTES_PER_ROW + x / 8];
    uint8_t mask = 0x80 >> (x % 8);
    if (color == COLOR_WHITE) {
        *byte |= mask;
    } else {
        *byte &= ~mask;
    }
}

bool canvas_get_landscape_pixel(const canvas_t *canvas, int x, int y)
{
    if (x < 0 || x >= CANVAS_WIDTH || y < 0 || y >= CANVAS_HEIGHT) {
        return true;
    }
    return (canvas->buffer[y * CANVAS_BYTES_PER_ROW + x / 8] & (0x80 >> (x % 8))) != 0;
}

void canvas_fill_rect(canvas_t *canvas, int x, int y, int width, int height, color_t color)
{
    for (int row = y; row < y + height; row++) {
        for (int column = x; column < x + width; column++) {
            canvas_set_pixel(canvas, column, row, color);
        }
    }
}

void canvas_draw_line(canvas_t *canvas, int x0, int y0, int x1, int y1, int thickness, color_t color)
{
    int delta_x = abs(x1 - x0);
    int delta_y = -abs(y1 - y0);
    int step_x = x0 < x1 ? 1 : -1;
    int step_y = y0 < y1 ? 1 : -1;
    int error = delta_x + delta_y;
    int radius = thickness / 2;

    while (true) {
        if (thickness <= 1) {
            canvas_set_pixel(canvas, x0, y0, color);
        } else {
            canvas_fill_circle(canvas, x0, y0, radius, color);
        }
        if (x0 == x1 && y0 == y1) {
            break;
        }
        int doubled_error = 2 * error;
        if (doubled_error >= delta_y) {
            error += delta_y;
            x0 += step_x;
        }
        if (doubled_error <= delta_x) {
            error += delta_x;
            y0 += step_y;
        }
    }
}

void canvas_draw_bitmap(canvas_t *canvas, int x, int y, int width, int height, const uint8_t *pixels, color_t color)
{
    int bytes_per_row = (width + 7) / 8;
    for (int row = 0; row < height; row++) {
        for (int column = 0; column < width; column++) {
            if (pixels[row * bytes_per_row + column / 8] & (0x80 >> (column % 8))) {
                canvas_set_pixel(canvas, x + column, y + row, color);
            }
        }
    }
}

void canvas_fill_circle(canvas_t *canvas, int center_x, int center_y, int radius, color_t color)
{
    int radius_squared = radius * radius + radius;
    for (int offset_y = -radius; offset_y <= radius; offset_y++) {
        for (int offset_x = -radius; offset_x <= radius; offset_x++) {
            if (offset_x * offset_x + offset_y * offset_y <= radius_squared) {
                canvas_set_pixel(canvas, center_x + offset_x, center_y + offset_y, color);
            }
        }
    }
}

void canvas_draw_circle(canvas_t *canvas, int center_x, int center_y, int radius, int thickness, color_t color)
{
    int outer_squared = radius * radius + radius;
    int inner_radius = radius - thickness;
    int inner_squared = inner_radius > 0 ? inner_radius * inner_radius + inner_radius : -1;
    for (int offset_y = -radius; offset_y <= radius; offset_y++) {
        for (int offset_x = -radius; offset_x <= radius; offset_x++) {
            int distance_squared = offset_x * offset_x + offset_y * offset_y;
            if (distance_squared <= outer_squared && distance_squared > inner_squared) {
                canvas_set_pixel(canvas, center_x + offset_x, center_y + offset_y, color);
            }
        }
    }
}

static const char *decode_utf8(const char *text, uint32_t *codepoint)
{
    const uint8_t *bytes = (const uint8_t *)text;
    if (bytes[0] < 0x80) {
        *codepoint = bytes[0];
        return text + 1;
    }
    *codepoint = '?';
    int length;
    uint32_t value;
    uint32_t minimum;
    if (bytes[0] >= 0xc2 && bytes[0] <= 0xdf) {
        length = 2;
        value = bytes[0] & 0x1f;
        minimum = 0x80;
    } else if (bytes[0] >= 0xe0 && bytes[0] <= 0xef) {
        length = 3;
        value = bytes[0] & 0x0f;
        minimum = 0x800;
    } else if (bytes[0] >= 0xf0 && bytes[0] <= 0xf4) {
        length = 4;
        value = bytes[0] & 0x07;
        minimum = 0x10000;
    } else {
        return text + 1;
    }
    for (int index = 1; index < length; index++) {
        if ((bytes[index] & 0xc0) != 0x80) {
            return text + index;
        }
        value = (value << 6) | (bytes[index] & 0x3f);
    }
    if (value >= minimum && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff)) {
        *codepoint = value;
    }
    return text + length;
}

int canvas_text_width(const font_t *font, const char *text)
{
    int width = 0;
    while (*text != '\0') {
        uint32_t codepoint;
        text = decode_utf8(text, &codepoint);
        text_glyph_t glyph;
        if (font_find_glyph(font, codepoint, &glyph)) {
            width += glyph.advance * glyph.scale;
        }
    }
    return width;
}

static void draw_glyph(canvas_t *canvas, const text_glyph_t *glyph, int x, int y, color_t color)
{
    glyph_bitmap_t bitmap;
    if (!font_glyph_bitmap(glyph, &bitmap)) {
        return;
    }
    int scale = glyph->scale;
    int left = x + bitmap.x_offset * scale;
    int top = y + bitmap.y_offset * scale;
    int bytes_per_row = (bitmap.width + 7) / 8;
    for (int row = 0; row < bitmap.height; row++) {
        for (int column = 0; column < bitmap.width; column++) {
            if (bitmap.pixels[row * bytes_per_row + column / 8] & (0x80 >> (column % 8))) {
                canvas_fill_rect(canvas, left + column * scale, top + row * scale, scale, scale, color);
            }
        }
    }
}

int canvas_draw_text(canvas_t *canvas, const font_t *font, int x, int y, const char *text, text_align_t align, color_t color)
{
    int width = canvas_text_width(font, text);
    if (align == TEXT_ALIGN_CENTER) {
        x -= width / 2;
    } else if (align == TEXT_ALIGN_RIGHT) {
        x -= width;
    }
    while (*text != '\0') {
        uint32_t codepoint;
        text = decode_utf8(text, &codepoint);
        text_glyph_t glyph;
        if (font_find_glyph(font, codepoint, &glyph)) {
            draw_glyph(canvas, &glyph, x, y, color);
            x += glyph.advance * glyph.scale;
        }
    }
    return width;
}
