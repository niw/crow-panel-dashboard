#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "font.h"

// Dimensions of the landscape framebuffer sent to the display.
#define CANVAS_WIDTH 792
#define CANVAS_HEIGHT 272
#define CANVAS_BYTES_PER_ROW (CANVAS_WIDTH / 8)
#define CANVAS_BUFFER_SIZE (CANVAS_BYTES_PER_ROW * CANVAS_HEIGHT)

typedef enum {
    COLOR_BLACK = 0,
    COLOR_WHITE = 1,
} color_t;

typedef enum {
    TEXT_ALIGN_LEFT,
    TEXT_ALIGN_CENTER,
    TEXT_ALIGN_RIGHT,
} text_align_t;

// How far the device is turned clockwise from its normal landscape position.
typedef enum {
    CANVAS_ROTATION_0 = 0,
    CANVAS_ROTATION_90 = 90,
    CANVAS_ROTATION_180 = 180,
    CANVAS_ROTATION_270 = 270,
} canvas_rotation_t;

// A 1-bit image in landscape buffer order. Bits set to 1 are white.
typedef struct {
    uint8_t buffer[CANVAS_BUFFER_SIZE];
    canvas_rotation_t rotation;
    // When set, pixels outside the clip rectangle are not drawn.
    bool has_clip;
    int clip_x;
    int clip_y;
    int clip_width;
    int clip_height;
} canvas_t;

static inline bool canvas_is_portrait(canvas_rotation_t rotation)
{
    return rotation == CANVAS_ROTATION_90 || rotation == CANVAS_ROTATION_270;
}

static inline int canvas_width(canvas_rotation_t rotation)
{
    return canvas_is_portrait(rotation) ? CANVAS_HEIGHT : CANVAS_WIDTH;
}

static inline int canvas_height(canvas_rotation_t rotation)
{
    return canvas_is_portrait(rotation) ? CANVAS_WIDTH : CANVAS_HEIGHT;
}

void canvas_set_clip(canvas_t *canvas, int x, int y, int width, int height);
void canvas_clear_clip(canvas_t *canvas);

void canvas_fill(canvas_t *canvas, color_t color);
void canvas_set_pixel(canvas_t *canvas, int x, int y, color_t color);
// Reads the framebuffer in landscape coordinates for the panel driver.
bool canvas_get_landscape_pixel(const canvas_t *canvas, int x, int y);
void canvas_fill_rect(canvas_t *canvas, int x, int y, int width, int height, color_t color);
void canvas_draw_line(canvas_t *canvas, int x0, int y0, int x1, int y1, int thickness, color_t color);
void canvas_fill_circle(canvas_t *canvas, int center_x, int center_y, int radius, color_t color);
void canvas_draw_circle(canvas_t *canvas, int center_x, int center_y, int radius, int thickness, color_t color);

// Draws the ink of a 1-bit bitmap in the color with its top left at (x, y), leaving its other pixels as they are.
// Its rows are padded to whole bytes, the most significant bit is the leftmost pixel, and bits set to 1 are ink.
void canvas_draw_bitmap(canvas_t *canvas, int x, int y, int width, int height, const uint8_t *pixels, color_t color);

// Text is UTF-8. Only code points present in the font are drawn. `y` is the baseline.
int canvas_text_width(const font_t *font, const char *text);
int canvas_draw_text(canvas_t *canvas, const font_t *font, int x, int y, const char *text, text_align_t align, color_t color);
