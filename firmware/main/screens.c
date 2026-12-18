#include "screens.h"

#include <stdio.h>
#include <string.h>

#include "esp_log.h"

#define CENTER_X (CANVAS_WIDTH / 2)
#define PAIRING_CODE_GROUP_GAP 64
#define DIVIDER_MARGIN 20
#define ERROR_INSET 8
#define STATUS_BAR_HEIGHT 28
#define STATUS_BAR_INSET 10

static const char *TAG = "screens";

void screens_render_setup(canvas_t *canvas, const setup_screen_state_t *state)
{
    char text[64];

    canvas_fill(canvas, COLOR_WHITE);
    canvas_draw_text(canvas, &font_medium, CENTER_X, 56, "Setup", TEXT_ALIGN_CENTER, COLOR_BLACK);
    canvas_fill_rect(canvas, CENTER_X - 160, 72, 320, 2, COLOR_BLACK);
    canvas_draw_text(canvas, &font_small, CENTER_X, 112, "Open Devices in the web app, and choose Add device",
                     TEXT_ALIGN_CENTER, COLOR_BLACK);
    canvas_draw_text(canvas, &font_small, CENTER_X, 140, "to set up Wi-Fi and the server over USB or Bluetooth.",
                     TEXT_ALIGN_CENTER, COLOR_BLACK);
    snprintf(text, sizeof(text), "Device: %s", state->device_name);
    canvas_draw_text(canvas, &font_medium, CENTER_X, 186, text, TEXT_ALIGN_CENTER, COLOR_BLACK);
    canvas_draw_text(canvas, &font_small, CENTER_X, 222, state->status, TEXT_ALIGN_CENTER, COLOR_BLACK);
    if (state->hint != NULL) {
        canvas_draw_text(canvas, &font_small, CENTER_X, 256, state->hint, TEXT_ALIGN_CENTER, COLOR_BLACK);
    }
}

void screens_render_message(canvas_t *canvas, const char *title, const char *detail, const char *hint)
{
    int center_x = canvas_width(canvas->rotation) / 2;
    int top = (canvas_height(canvas->rotation) - CANVAS_HEIGHT) / 2;
    canvas_fill(canvas, COLOR_WHITE);
    canvas_draw_text(canvas, &font_medium, center_x, top + 96, title, TEXT_ALIGN_CENTER, COLOR_BLACK);
    if (detail != NULL) {
        canvas_draw_text(canvas, &font_small, center_x, top + 150, detail, TEXT_ALIGN_CENTER, COLOR_BLACK);
    }
    if (hint != NULL) {
        canvas_draw_text(canvas, &font_small, center_x, top + 200, hint, TEXT_ALIGN_CENTER, COLOR_BLACK);
    }
}

void screens_render_pairing(canvas_t *canvas, const char *pairing_code, const char *server_url)
{
    char text[160];
    canvas_fill(canvas, COLOR_WHITE);
    canvas_draw_text(canvas, &font_medium, CENTER_X, 52, "Pair this CrowPanel", TEXT_ALIGN_CENTER, COLOR_BLACK);

    // The code is shown in two groups of three digits, which are easier to read and type.
    char groups[2][4] = {{0}, {0}};
    strncpy(groups[0], pairing_code, 3);
    if (strlen(pairing_code) > 3) {
        strncpy(groups[1], pairing_code + 3, 3);
    }
    int widths[2] = {canvas_text_width(&font_clock, groups[0]), canvas_text_width(&font_clock, groups[1])};
    int x = CENTER_X - (widths[0] + PAIRING_CODE_GROUP_GAP + widths[1]) / 2;
    int baseline = 92 + font_cap_height(&font_clock);
    canvas_draw_text(canvas, &font_clock, x, baseline, groups[0], TEXT_ALIGN_LEFT, COLOR_BLACK);
    canvas_draw_text(canvas, &font_clock, x + widths[0] + PAIRING_CODE_GROUP_GAP, baseline, groups[1], TEXT_ALIGN_LEFT,
                     COLOR_BLACK);

    snprintf(text, sizeof(text), "Enter this code at %s", server_url);
    canvas_draw_text(canvas, &font_small, CENTER_X, 252, text, TEXT_ALIGN_CENTER, COLOR_BLACK);
}

void screens_draw_status_bar(canvas_t *canvas, const char *message)
{
    int top = canvas_height(canvas->rotation) - STATUS_BAR_HEIGHT;
    canvas_fill_rect(canvas, 0, top, canvas_width(canvas->rotation), STATUS_BAR_HEIGHT, COLOR_BLACK);
    int baseline = top + (STATUS_BAR_HEIGHT + font_cap_height(&font_small)) / 2;
    canvas_draw_text(canvas, &font_small, STATUS_BAR_INSET, baseline, message, TEXT_ALIGN_LEFT, COLOR_WHITE);
}

// Lines between the slots, with margins at the edges of the canvas only, so that stacked slots share one line.
static void draw_dividers(canvas_t *canvas, const screen_t *screen)
{
    bool is_portrait = canvas_is_portrait(canvas->rotation);
    int width = canvas_width(canvas->rotation);
    int height = canvas_height(canvas->rotation);
    for (int index = 0; index < screen->slot_count; index++) {
        script_rect_t slot = screen->slots[index].rect;
        int right = slot.x + slot.width;
        int bottom = slot.y + slot.height;
        if (slot.x > 0) {
            int start = slot.y + (is_portrait || slot.y == 0 ? DIVIDER_MARGIN : 0);
            int end = bottom - (is_portrait || bottom == height ? DIVIDER_MARGIN : 0);
            canvas_fill_rect(canvas, slot.x - 1, start, 2, end - start, COLOR_BLACK);
        }
        if (slot.y > 0) {
            int start = slot.x + (!is_portrait || slot.x == 0 ? DIVIDER_MARGIN : 0);
            int end = right - (!is_portrait || right == width ? DIVIDER_MARGIN : 0);
            canvas_fill_rect(canvas, start, slot.y - 1, end - start, 2, COLOR_BLACK);
        }
    }
}

// Shows what went wrong in the slot in place of the widget.
static void draw_script_error(canvas_t *canvas, script_rect_t slot, const char *message)
{
    char text[SCREEN_ERROR_SIZE + 8];
    snprintf(text, sizeof(text), "Error: %s", message);
    canvas_set_clip(canvas, slot.x, slot.y, slot.width, slot.height);
    canvas_fill_rect(canvas, slot.x, slot.y, slot.width, slot.height, COLOR_WHITE);
    int baseline = slot.y + ERROR_INSET + font_cap_height(&font_small);
    canvas_draw_text(canvas, &font_small, slot.x + ERROR_INSET, baseline,
                     text, TEXT_ALIGN_LEFT, COLOR_BLACK);
    canvas_clear_clip(canvas);
}

void screens_render_dashboard(canvas_t *canvas, const screen_t *screen, time_t now)
{
    canvas_fill(canvas, COLOR_WHITE);
    draw_dividers(canvas, screen);
    for (int index = 0; index < screen->slot_count; index++) {
        const screen_slot_t *slot = &screen->slots[index];
        if (slot->error[0] != '\0') {
            draw_script_error(canvas, slot->rect, slot->error);
            continue;
        }
        if (slot->script == NULL) {
            continue;
        }
        int32_t utc_offset = utc_offset_at(screen_slot_utc_offsets(screen, slot), now);
        time_t local = now + utc_offset;
        struct tm time;
        gmtime_r(&local, &time);
        char error[SCREEN_ERROR_SIZE];
        if (script_render(slot->script, canvas, slot->rect, now, &time, utc_offset, screen_slot_time_zone(screen, slot),
                          error, sizeof(error)) != ESP_OK) {
            ESP_LOGW(TAG, "Failed to render slot %d: %s", index + 1, error);
            draw_script_error(canvas, slot->rect, error);
        }
    }
}
