#pragma once

#include "canvas.h"
#include "esp_err.h"

typedef enum {
    // Redraws every pixel with a flashing waveform. Use it periodically to clear ghosting.
    EPD_REFRESH_FULL,
    // Redraws every pixel with a shorter waveform. It flashes briefly and leaves slight ghosting.
    EPD_REFRESH_FAST,
    // Drives only the pixels that changed since the last refresh, without flashing, and leaves ghosting that a full
    // refresh clears. The panel has to show the last image that epd_show sent, since it keeps it as the old image.
    EPD_REFRESH_PARTIAL,
} epd_refresh_mode_t;

// Does nothing when the display has started already.
esp_err_t epd_init(void);
// The times that a partial refresh drives the pixels again, which is CONFIG_DASHBOARD_PARTIAL_REFRESH_AGAIN unless it
// is set.
void epd_set_partial_again_count(int count);
int epd_partial_again_count(void);

typedef enum {
    // Drives every pixel again toward the color that it has, which also clears the ghosting that earlier partial
    // refreshes left on the pixels that did not change.
    EPD_AGAIN_ALL_PIXELS,
    // Drives only the pixels that changed again.
    EPD_AGAIN_CHANGED_PIXELS,
} epd_again_scope_t;

// Which pixels a partial refresh drives again, which is EPD_AGAIN_ALL_PIXELS unless it is set.
void epd_set_partial_again_scope(epd_again_scope_t scope);
epd_again_scope_t epd_partial_again_scope(void);
esp_err_t epd_show(const canvas_t *canvas, epd_refresh_mode_t mode);

// Holds the levels of the panel's pins through the chip's deep sleep. epd_init releases them.
void epd_hold_for_deep_sleep(void);
