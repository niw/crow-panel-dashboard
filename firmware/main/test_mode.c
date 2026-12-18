#include "test_mode.h"

#include <stdio.h>

#include "buttons.h"
#include "epd.h"
#include "esp_log.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/task.h"

#define HEADER_BASELINE 26
#define CONTENT_TOP 40
#define CONTENT_BOTTOM 228
#define CONTENT_HEIGHT (CONTENT_BOTTOM - CONTENT_TOP)
#define MENU_TOP 240
#define MENU_HEIGHT 28
#define MENU_PADDING 10
#define MENU_GAP 6
#define CHECKER_SIZE 16
#define REPEATED_REFRESHES 10
#define MAXIMUM_AGAIN_COUNT 4
#define BUTTON_POLL_MS 50

static const char *TAG = "test_mode";

typedef enum {
    // A number that counts up, which changes a small area as a clock does.
    PATTERN_COUNTER,
    // Halves of the display in black and white that swap, which changes a large area.
    PATTERN_HALVES,
    // A checkerboard that inverts, which changes many edges.
    PATTERN_CHECKERBOARD,
    PATTERN_COUNT,
} pattern_t;

static const char *const pattern_names[PATTERN_COUNT] = {"Counter", "Halves", "Checkerboard"};

typedef enum {
    ITEM_PARTIAL,
    ITEM_REPEATED_PARTIAL,
    ITEM_FULL,
    ITEM_PATTERN,
    ITEM_AGAIN,
    ITEM_SCOPE,
    ITEM_LEAVE,
    ITEM_COUNT,
} item_t;

typedef struct {
    pattern_t pattern;
    item_t selected_item;
    // Advances with each partial refresh of the pattern, which changes it.
    int frame;
    bool has_refreshed;
    epd_refresh_mode_t last_mode;
    int last_again_count;
    epd_again_scope_t last_again_scope;
    int64_t last_milliseconds;
} test_state_t;

static const char *mode_name(epd_refresh_mode_t mode)
{
    switch (mode) {
    case EPD_REFRESH_FULL:
        return "Full";
    case EPD_REFRESH_FAST:
        return "Fast";
    case EPD_REFRESH_PARTIAL:
        return "Partial";
    }
    return "";
}

static const char *scope_name(epd_again_scope_t scope)
{
    return scope == EPD_AGAIN_ALL_PIXELS ? "All" : "Changed";
}

static void item_label(const test_state_t *state, item_t item, char *text, size_t size)
{
    switch (item) {
    case ITEM_PARTIAL:
        snprintf(text, size, "Partial");
        break;
    case ITEM_REPEATED_PARTIAL:
        snprintf(text, size, "Partial x%d", REPEATED_REFRESHES);
        break;
    case ITEM_FULL:
        snprintf(text, size, "Full");
        break;
    case ITEM_PATTERN:
        snprintf(text, size, "Pattern: %s", pattern_names[state->pattern]);
        break;
    case ITEM_AGAIN:
        snprintf(text, size, "Again: %d", epd_partial_again_count());
        break;
    case ITEM_SCOPE:
        snprintf(text, size, "Again on: %s", scope_name(epd_partial_again_scope()));
        break;
    case ITEM_LEAVE:
        snprintf(text, size, "Leave");
        break;
    case ITEM_COUNT:
        text[0] = '\0';
        break;
    }
}

static void draw_pattern(canvas_t *canvas, const test_state_t *state)
{
    bool is_inverted = state->frame % 2 == 1;
    switch (state->pattern) {
    case PATTERN_COUNTER: {
        char text[16];
        snprintf(text, sizeof(text), "%d", state->frame);
        canvas_draw_text(canvas, &font_clock, CANVAS_WIDTH / 2,
                         CONTENT_TOP + CONTENT_HEIGHT / 2 + font_cap_height(&font_clock) / 2, text, TEXT_ALIGN_CENTER,
                         COLOR_BLACK);
        break;
    }
    case PATTERN_HALVES:
        canvas_fill_rect(canvas, is_inverted ? CANVAS_WIDTH / 2 : 0, CONTENT_TOP, CANVAS_WIDTH / 2, CONTENT_HEIGHT,
                         COLOR_BLACK);
        break;
    case PATTERN_CHECKERBOARD:
        for (int y = CONTENT_TOP; y < CONTENT_BOTTOM; y += CHECKER_SIZE) {
            for (int x = 0; x < CANVAS_WIDTH; x += CHECKER_SIZE) {
                bool is_black = ((x + y - CONTENT_TOP) / CHECKER_SIZE) % 2 == 0;
                if (is_black != is_inverted) {
                    int height = y + CHECKER_SIZE > CONTENT_BOTTOM ? CONTENT_BOTTOM - y : CHECKER_SIZE;
                    canvas_fill_rect(canvas, x, y, CHECKER_SIZE, height, COLOR_BLACK);
                }
            }
        }
        break;
    case PATTERN_COUNT:
        break;
    }
}

// Draws the items in a row, with the selected one inverted.
static void draw_menu(canvas_t *canvas, const test_state_t *state)
{
    char labels[ITEM_COUNT][32];
    for (int item = 0; item < ITEM_COUNT; item++) {
        item_label(state, item, labels[item], sizeof(labels[item]));
    }
    // The smaller font is used when the items do not fit.
    const font_t *font = &font_small;
    int total_width = 0;
    for (int attempt = 0; attempt < 2; attempt++) {
        total_width = MENU_GAP * (ITEM_COUNT - 1);
        for (int item = 0; item < ITEM_COUNT; item++) {
            total_width += canvas_text_width(font, labels[item]) + MENU_PADDING * 2;
        }
        if (total_width <= CANVAS_WIDTH) {
            break;
        }
        font = &font_tiny;
    }
    int x = (CANVAS_WIDTH - total_width) / 2;
    int baseline = MENU_TOP + MENU_HEIGHT / 2 + font_cap_height(font) / 2;
    for (int item = 0; item < ITEM_COUNT; item++) {
        int width = canvas_text_width(font, labels[item]) + MENU_PADDING * 2;
        bool is_selected = item == state->selected_item;
        if (is_selected) {
            canvas_fill_rect(canvas, x, MENU_TOP, width, MENU_HEIGHT, COLOR_BLACK);
        }
        canvas_draw_text(canvas, font, x + MENU_PADDING, baseline, labels[item], TEXT_ALIGN_LEFT,
                         is_selected ? COLOR_WHITE : COLOR_BLACK);
        x += width + MENU_GAP;
    }
}

static void render(canvas_t *canvas, const test_state_t *state)
{
    char text[96];
    canvas->rotation = CANVAS_ROTATION_0;
    canvas_fill(canvas, COLOR_WHITE);
    if (state->has_refreshed) {
        snprintf(text, sizeof(text), "Test mode   Last: %s, again %d on %s, %lld ms", mode_name(state->last_mode),
                 state->last_again_count, scope_name(state->last_again_scope), state->last_milliseconds);
    } else {
        snprintf(text, sizeof(text), "Test mode");
    }
    canvas_draw_text(canvas, &font_small, 10, HEADER_BASELINE, text, TEXT_ALIGN_LEFT, COLOR_BLACK);
    draw_pattern(canvas, state);
    draw_menu(canvas, state);
}

static void refresh(canvas_t *canvas, test_state_t *state, epd_refresh_mode_t mode)
{
    render(canvas, state);
    int64_t start_time = esp_timer_get_time();
    epd_show(canvas, mode);
    state->last_milliseconds = (esp_timer_get_time() - start_time) / 1000;
    state->last_mode = mode;
    state->last_again_count = epd_partial_again_count();
    state->last_again_scope = epd_partial_again_scope();
    state->has_refreshed = true;
    ESP_LOGI(TAG, "%s, frame %d: %s refresh, again %d on %s, in %lld ms", pattern_names[state->pattern],
             state->frame, mode_name(mode), state->last_again_count, scope_name(state->last_again_scope),
             state->last_milliseconds);
}

static void wait_until_released(button_t button)
{
    while (buttons_is_pressed(button)) {
        vTaskDelay(pdMS_TO_TICKS(BUTTON_POLL_MS));
    }
}

static void run_selected_item(canvas_t *canvas, test_state_t *state, QueueHandle_t button_queue)
{
    switch (state->selected_item) {
    case ITEM_PARTIAL:
        state->frame++;
        refresh(canvas, state, EPD_REFRESH_PARTIAL);
        break;
    case ITEM_REPEATED_PARTIAL:
        for (int time = 0; time < REPEATED_REFRESHES; time++) {
            state->frame++;
            refresh(canvas, state, EPD_REFRESH_PARTIAL);
        }
        // NOTE: The presses during the refreshes are left out, so that they do not run afterward.
        xQueueReset(button_queue);
        break;
    case ITEM_FULL:
        refresh(canvas, state, EPD_REFRESH_FULL);
        break;
    case ITEM_PATTERN:
        state->pattern = (state->pattern + 1) % PATTERN_COUNT;
        refresh(canvas, state, EPD_REFRESH_PARTIAL);
        break;
    case ITEM_AGAIN:
        epd_set_partial_again_count((epd_partial_again_count() + 1) % (MAXIMUM_AGAIN_COUNT + 1));
        refresh(canvas, state, EPD_REFRESH_PARTIAL);
        break;
    case ITEM_SCOPE:
        epd_set_partial_again_scope(epd_partial_again_scope() == EPD_AGAIN_ALL_PIXELS ? EPD_AGAIN_CHANGED_PIXELS
                                                                                       : EPD_AGAIN_ALL_PIXELS);
        refresh(canvas, state, EPD_REFRESH_PARTIAL);
        break;
    case ITEM_LEAVE:
        ESP_LOGI(TAG, "Leaving test mode");
        esp_restart();
        break;
    case ITEM_COUNT:
        break;
    }
}

void test_mode_run(canvas_t *canvas, QueueHandle_t button_queue)
{
    ESP_LOGI(TAG, "Entering test mode");
    ESP_ERROR_CHECK(epd_init());
    // NOTE: Menu is held to enter, so its press is left out.
    wait_until_released(BUTTON_MENU);
    xQueueReset(button_queue);

    test_state_t state = {.pattern = PATTERN_COUNTER, .selected_item = ITEM_PARTIAL};
    // A partial refresh needs the image that the panel shows, so the test starts with a full refresh.
    refresh(canvas, &state, EPD_REFRESH_FULL);

    while (true) {
        button_event_t event;
        if (xQueueReceive(button_queue, &event, portMAX_DELAY) != pdTRUE || event.type != BUTTON_EVENT_PRESSED) {
            continue;
        }
        switch (event.button) {
        case BUTTON_UP:
            state.selected_item = (state.selected_item + ITEM_COUNT - 1) % ITEM_COUNT;
            refresh(canvas, &state, EPD_REFRESH_PARTIAL);
            break;
        case BUTTON_DOWN:
            state.selected_item = (state.selected_item + 1) % ITEM_COUNT;
            refresh(canvas, &state, EPD_REFRESH_PARTIAL);
            break;
        case BUTTON_OK:
            run_selected_item(canvas, &state, button_queue);
            break;
        case BUTTON_MENU:
        case BUTTON_EXIT:
            break;
        }
    }
}
