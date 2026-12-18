#pragma once

#include <time.h>

#include "canvas.h"
#include "screen_client.h"

typedef struct {
    const char *device_name;
    const char *status;
    // Optional line at the bottom, such as how to cancel.
    const char *hint;
} setup_screen_state_t;

void screens_render_setup(canvas_t *canvas, const setup_screen_state_t *state);

// Renders a full-screen message, such as an error, with up to two lines of detail.
void screens_render_message(canvas_t *canvas, const char *title, const char *detail, const char *hint);

// Renders the code that pairs the device, and where to enter it.
void screens_render_pairing(canvas_t *canvas, const char *pairing_code, const char *server_url);

// Draws a bar across the bottom of the screen with the message, such as why the screen could not be fetched, over
// what the canvas shows.
void screens_draw_status_bar(canvas_t *canvas, const char *message);

// Renders the widgets of the screen at the UTC time, with dividers between the slots, as
// web/shared/lua-screen.ts does for the preview.
void screens_render_dashboard(canvas_t *canvas, const screen_t *screen, time_t now);
