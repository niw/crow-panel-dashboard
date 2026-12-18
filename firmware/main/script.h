#pragma once

#include <stddef.h>
#include <stdint.h>
#include <time.h>

#include "canvas.h"
#include "cJSON.h"
#include "esp_err.h"

// A widget script in Lua, which draws a slot of the display with the functions of the `draw` table.
// The script defines `render(slot, time, settings, data)`, which gets the slot as {x, y, width, height}, the local
// time as {year, month, day, hour, minute, second, weekday}, where weekday 1 is Sunday, and the widget's settings
// and data as tables. web/shared/lua-screen.ts runs scripts the same way for the web app's preview.
typedef struct script script_t;

typedef struct {
    int x;
    int y;
    int width;
    int height;
} script_rect_t;

// The longest URL of a data, as MAX_URL_LENGTH in web/shared/widget-definition.ts.
#define SCRIPT_MAXIMUM_URL_LENGTH 1000

// Loads the script and runs its top level. `images`, the IDs of the widget's own images by their names, becomes the
// global `images`. `settings` becomes the table that render and the URL functions of the data get. Each may be NULL.
// On failure, `error` describes it.
esp_err_t script_load(const char *source, size_t length, const char *name, const cJSON *images,
                      const cJSON *settings, const cJSON *location_offsets, script_t **script, char *error,
                      size_t error_size);

// Calls the function that the script's `widget` table has as the URL of the data named `name`, with the settings, and
// copies the http or https URL that it returns into `url`, which has room for SCRIPT_MAXIMUM_URL_LENGTH characters.
esp_err_t script_data_url(script_t *script, const char *name, char *url, char *error, size_t error_size);

// Makes `data` the table that render gets, or nil when it is NULL.
esp_err_t script_set_data(script_t *script, const cJSON *data, char *error, size_t error_size);

// Calls the script's `render` to draw in the slot. Drawing outside the slot is clipped. `time` is the local time in
// the time zone named `time_zone`, which is `utc_offset` seconds from UTC.
esp_err_t script_render(script_t *script, canvas_t *canvas, script_rect_t slot, time_t now, const struct tm *time,
                        int32_t utc_offset, const char *time_zone, char *error, size_t error_size);

// The bytes that the script's Lua state uses now, and at most so far.
size_t script_memory_used(const script_t *script);
size_t script_memory_peak(const script_t *script);

void script_free(script_t *script);
