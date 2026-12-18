#include "buttons.h"

#include "driver/gpio.h"
#include "esp_check.h"
#include "esp_sleep.h"
#include "freertos/task.h"

#define POLL_INTERVAL_MS 20
#define DEBOUNCE_COUNT 2
#define LONG_PRESS_COUNT (2000 / POLL_INTERVAL_MS)

static const char *TAG = "buttons";

// Indexed by `button_t`. All buttons are active low.
static const gpio_num_t button_pins[] = {
    [BUTTON_MENU] = GPIO_NUM_2,
    [BUTTON_EXIT] = GPIO_NUM_1,
    [BUTTON_UP] = GPIO_NUM_6,
    [BUTTON_DOWN] = GPIO_NUM_4,
    [BUTTON_OK] = GPIO_NUM_5,
};

#define BUTTON_COUNT (sizeof(button_pins) / sizeof(button_pins[0]))

static TaskHandle_t poll_task_handle;

static void post_event(QueueHandle_t queue, button_t button, button_event_type_t type)
{
    button_event_t event = {
        .button = button,
        .type = type,
    };
    xQueueSend(queue, &event, 0);
}

static bool is_any_pressed(void)
{
    for (int button = 0; button < BUTTON_COUNT; button++) {
        if (buttons_is_pressed(button)) {
            return true;
        }
    }
    return false;
}

static void set_interrupts_enabled(bool is_enabled)
{
    for (int button = 0; button < BUTTON_COUNT; button++) {
        if (is_enabled) {
            gpio_intr_enable(button_pins[button]);
        } else {
            gpio_intr_disable(button_pins[button]);
        }
    }
}

// The interrupts trigger while a button is low, so they stay off until every button is released.
static void handle_interrupt(void *argument)
{
    set_interrupts_enabled(false);
    BaseType_t should_yield = pdFALSE;
    vTaskNotifyGiveFromISR(poll_task_handle, &should_yield);
    portYIELD_FROM_ISR(should_yield);
}

// NOTE: The task sleeps until a button is pressed, so that the chip can sleep too, and polls the buttons only
// while one is held, to debounce them and to tell a long press.
static void poll_task(void *argument)
{
    QueueHandle_t queue = argument;
    int pressed_counts[BUTTON_COUNT] = {0};

    while (true) {
        ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        do {
            for (int button = 0; button < BUTTON_COUNT; button++) {
                if (!buttons_is_pressed(button)) {
                    pressed_counts[button] = 0;
                    continue;
                }
                if (pressed_counts[button] <= LONG_PRESS_COUNT) {
                    pressed_counts[button]++;
                }
                if (pressed_counts[button] == DEBOUNCE_COUNT) {
                    post_event(queue, button, BUTTON_EVENT_PRESSED);
                } else if (pressed_counts[button] == LONG_PRESS_COUNT) {
                    post_event(queue, button, BUTTON_EVENT_LONG_PRESSED);
                }
            }
            vTaskDelay(pdMS_TO_TICKS(POLL_INTERVAL_MS));
        } while (is_any_pressed());
        for (int button = 0; button < BUTTON_COUNT; button++) {
            pressed_counts[button] = 0;
        }
        set_interrupts_enabled(true);
    }
}

esp_err_t buttons_start(QueueHandle_t queue)
{
    uint64_t pin_mask = 0;
    for (int button = 0; button < BUTTON_COUNT; button++) {
        pin_mask |= BIT64(button_pins[button]);
    }
    gpio_config_t config = {
        .pin_bit_mask = pin_mask,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
        // NOTE: The interrupts start after their handler is added, since a button that is held, such as the one
        // that woke the chip, would otherwise trigger them without end.
        .intr_type = GPIO_INTR_DISABLE,
    };
    ESP_RETURN_ON_ERROR(gpio_config(&config), TAG, "Failed to configure the button pins");

    BaseType_t created = xTaskCreate(poll_task, "buttons", 2048, queue, 5, &poll_task_handle);
    ESP_RETURN_ON_FALSE(created == pdPASS, ESP_ERR_NO_MEM, TAG, "Failed to create the task");

    esp_err_t error = gpio_install_isr_service(0);
    ESP_RETURN_ON_FALSE(error == ESP_OK || error == ESP_ERR_INVALID_STATE, error, TAG,
                        "Failed to install the interrupt service");
    for (int button = 0; button < BUTTON_COUNT; button++) {
        ESP_RETURN_ON_ERROR(gpio_isr_handler_add(button_pins[button], handle_interrupt, NULL), TAG,
                            "Failed to add the interrupt handler");
        ESP_RETURN_ON_ERROR(gpio_wakeup_enable(button_pins[button], GPIO_INTR_LOW_LEVEL), TAG,
                            "Failed to enable the wakeup");
        // NOTE: A low level, rather than an edge, also wakes the chip from light sleep.
        ESP_RETURN_ON_ERROR(gpio_set_intr_type(button_pins[button], GPIO_INTR_LOW_LEVEL), TAG,
                            "Failed to set the interrupt type");
    }
    set_interrupts_enabled(true);
    ESP_RETURN_ON_ERROR(esp_sleep_enable_gpio_wakeup(), TAG, "Failed to enable the GPIO wakeup");
    return ESP_OK;
}

esp_err_t buttons_enable_deep_sleep_wakeup(void)
{
    // NOTE: The wakeup by GPIO is for light sleep. Left on, it wakes the chip from deep sleep first, which then
    // does not tell the button.
    esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_GPIO);
    // NOTE: The buttons have pull-ups on the board, so the RTC domain does not need to keep them.
    uint64_t pin_mask = 0;
    for (int button = 0; button < BUTTON_COUNT; button++) {
        pin_mask |= BIT64(button_pins[button]);
    }
    return esp_sleep_enable_ext1_wakeup(pin_mask, ESP_EXT1_WAKEUP_ANY_LOW);
}

bool buttons_woke_up(button_t *button)
{
    if (!(esp_sleep_get_wakeup_causes() & BIT(ESP_SLEEP_WAKEUP_EXT1))) {
        return false;
    }
    uint64_t status = esp_sleep_get_ext1_wakeup_status();
    for (int candidate = 0; candidate < BUTTON_COUNT; candidate++) {
        if (status & BIT64(button_pins[candidate])) {
            *button = candidate;
            return true;
        }
    }
    return false;
}

bool buttons_is_pressed(button_t button)
{
    return gpio_get_level(button_pins[button]) == 0;
}
