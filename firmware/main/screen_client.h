#pragma once

#include <stdbool.h>
#include <stdint.h>
#include <time.h>

#include "esp_err.h"
#include "script.h"
#include "utc_offsets.h"

#define SCREEN_MAX_SLOTS 6
#define SCREEN_ERROR_SIZE 128
#define SCREEN_TIME_ZONE_SIZE 64

typedef struct {
    script_rect_t rect;
    // The slot's widget, or NULL when the slot is empty or its script failed to load.
    script_t *script;
    // Why the slot shows no widget, such as a script that failed to load, or an empty string.
    char error[SCREEN_ERROR_SIZE];
    // The IANA name and the offsets of the slot's own time zone, such as a clock's, or none for the screen's.
    char time_zone[SCREEN_TIME_ZONE_SIZE];
    utc_offsets_t utc_offsets;
    // Seconds between the times that the slot is drawn again, at the boundaries of its local time, or 0 for never.
    int update_seconds;
} screen_slot_t;

// What the device shows, as GET /api/device/:id/screen describes it. See web/shared/screen.ts.
typedef struct {
    bool is_pairing;
    canvas_rotation_t rotation;
    char pairing_code[8];
    int slot_count;
    screen_slot_t slots[SCREEN_MAX_SLOTS];
    // The IANA name of the device's time zone.
    char time_zone[SCREEN_TIME_ZONE_SIZE];
    utc_offsets_t utc_offsets;
} screen_t;

typedef struct {
    // Seconds until the next fetch, as requested by the server.
    int refresh_after_seconds;
} screen_fetch_result_t;

// Fetches the screen of the device as JSON into `body`, which the caller frees. `body` is NULL when the server
// answered that the screen has not changed since the previous fetch.
esp_err_t screen_client_fetch(const char *server_url, const char *device_id, const char *device_name, char **body,
                              screen_fetch_result_t *result);

// Fetches the data that the widgets of the screen in `body` need from their URLs when it is due, and the images
// that they draw when they changed, which needs the network. The widgets get it when the screen loads.
void screen_fetch_data(const char *server_url, const char *body);

// Replaces the screen with the one in `body`, loading its scripts with the data that the device fetched. The screen
// is empty on failure.
esp_err_t screen_load(const char *body, screen_t *screen);

// The offsets that apply to the slot: its own, or the screen's.
const utc_offsets_t *screen_slot_utc_offsets(const screen_t *screen, const screen_slot_t *slot);

// The IANA name of the time zone that applies to the slot: its own, or the screen's.
const char *screen_slot_time_zone(const screen_t *screen, const screen_slot_t *slot);

// When a slot of the screen is drawn again next, after `now`, or 0 when no slot is drawn again by the time.
time_t screen_next_update(const screen_t *screen, time_t now);

// Makes the next fetch return the screen even when it has not changed.
void screen_client_forget_screen(void);

// Frees the scripts of the screen, and empties it.
void screen_free(screen_t *screen);
