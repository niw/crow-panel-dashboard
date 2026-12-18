#pragma once

#include <stdbool.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

typedef enum {
    BUTTON_MENU,
    BUTTON_EXIT,
    BUTTON_UP,
    BUTTON_DOWN,
    BUTTON_OK,
} button_t;

typedef enum {
    BUTTON_EVENT_PRESSED,
    // Posted once while the button is held, after BUTTON_EVENT_PRESSED.
    BUTTON_EVENT_LONG_PRESSED,
} button_event_type_t;

typedef struct {
    button_t button;
    button_event_type_t type;
} button_event_t;

// Starts a task that posts a `button_event_t` to the queue for each press and long press.
esp_err_t buttons_start(QueueHandle_t queue);

bool buttons_is_pressed(button_t button);

// Makes a press of any button wake the chip from deep sleep.
esp_err_t buttons_enable_deep_sleep_wakeup(void);

// Whether a button woke the chip from deep sleep, and which.
bool buttons_woke_up(button_t *button);
