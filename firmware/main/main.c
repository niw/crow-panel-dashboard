#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>

#include "buttons.h"
#include "cJSON.h"
#include "cache.h"
#include "data_cache.h"
#include "driver/gpio.h"
#include "epd.h"
#include "esp_attr.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_pm.h"
#include "esp_rom_crc.h"
#include "esp_sleep.h"
#include "esp_system.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "images.h"
#include "network.h"
#include "provisioning.h"
#include "screen_client.h"
#include "screens.h"
#include "sdkconfig.h"
#include "settings.h"
#include "test_mode.h"

#define WIFI_CONNECT_TIMEOUT_MS 20000
#define WIFI_RECONNECT_TIMEOUT_MS 10000
#define RESTART_DELAY_MS 2000
// A failed fetch is tried again after this, and after twice as long each time it fails again, up to the maximum.
#define RETRY_AFTER_SECONDS 30
#define MAXIMUM_RETRY_AFTER_SECONDS (15 * 60)
// Failures in a row before the display shows the error, when it has no screen to show yet.
#define FAILURES_BEFORE_ERROR_SCREEN 3
#define TIME_WAIT_INTERVAL_MS 1000
#define TIME_SYNC_TIMEOUT_MS 10000
// The device waits in light sleep rather than deep sleep for anything this soon, which costs less than starting
// again.
#define STAY_AWAKE_MS 5000
// The extra time after a boundary, so that the next render happens after it.
#define WAKE_MARGIN_MS 50
#define BUTTON_RELEASE_POLL_MS 100
// The pins of the red LED and of the switch of the microSD slot's ground, which are kept low in deep sleep.
#define PIN_LED GPIO_NUM_41
#define PIN_SD_POWER GPIO_NUM_42
#define SCREEN_CACHE_KEY "screen"

static const char *TAG = "main";

// What lasts through deep sleep, in RTC memory, which a reset clears.
typedef struct {
    // When to fetch the screen next, in UTC seconds, or 0 for now.
    time_t next_fetch;
    time_t last_full_refresh;
    // The partial refreshes since the last refresh of the whole display, whose ghosting builds up.
    int partial_refresh_count;
    // What the display shows, so that the canvas is shown only when it changes.
    uint32_t shown_crc;
    canvas_rotation_t shown_rotation;
    bool has_shown;
    int failure_count;
    // Whether the last failure was that Wi-Fi did not connect, rather than that the server did not answer.
    bool has_wifi_failed;
} sleep_state_t;

static RTC_DATA_ATTR sleep_state_t state;
static canvas_t canvas;
static settings_t settings;
static char device_id[13];
static char device_name[24];
static QueueHandle_t button_queue;
static screen_t screen;
// The screen as the server last sent it, which the cache keeps, and which is loaded with the data.
static char *screen_body;
static bool is_screen_loaded;
static bool is_epd_ready;
// The button that woke the chip while it is still held, whose press the buttons post again, or NO_BUTTON.
#define NO_BUTTON (-1)
static int held_woken_button = NO_BUTTON;
// Held while light sleep would get in the way, such as during the setup over BLE.
static esp_pm_lock_handle_t no_sleep_lock;

static void load_device_identity(void)
{
    uint8_t mac[6];
    ESP_ERROR_CHECK(esp_read_mac(mac, ESP_MAC_WIFI_STA));
    snprintf(device_id, sizeof(device_id), "%02x%02x%02x%02x%02x%02x", mac[0], mac[1], mac[2], mac[3], mac[4],
             mac[5]);
    snprintf(device_name, sizeof(device_name), "CrowPanel-%02X%02X", mac[4], mac[5]);
}

// NOTE: The panel starts only when there is something to show, so that a wake that changes nothing is short.
static void show(epd_refresh_mode_t mode)
{
    if (!is_epd_ready) {
        ESP_ERROR_CHECK(epd_init());
        is_epd_ready = true;
    }
    // Fast refreshes leave faint ghosting, so clear it with a full refresh periodically.
    time_t now = time(NULL);
    if (state.last_full_refresh == 0 ||
        now - state.last_full_refresh >= CONFIG_DASHBOARD_FULL_REFRESH_INTERVAL_MINUTES * 60) {
        mode = EPD_REFRESH_FULL;
    }
    // Partial refreshes leave more ghosting with each one, so a fast refresh of the whole display follows them.
    if (mode == EPD_REFRESH_PARTIAL && state.partial_refresh_count >= CONFIG_DASHBOARD_PARTIAL_REFRESHES) {
        mode = EPD_REFRESH_FAST;
    }
    if (mode == EPD_REFRESH_FULL) {
        state.last_full_refresh = now;
    }
    state.partial_refresh_count = mode == EPD_REFRESH_PARTIAL ? state.partial_refresh_count + 1 : 0;
    epd_show(&canvas, mode);
}

static void show_setup_screen(const char *status, const char *hint, epd_refresh_mode_t mode)
{
    setup_screen_state_t state = {
        .device_name = device_name,
        .status = status,
        .hint = hint,
    };
    canvas.rotation = CANVAS_ROTATION_0;
    screens_render_setup(&canvas, &state);
    show(mode);
}

static void restart_after_delay(void)
{
    vTaskDelay(pdMS_TO_TICKS(RESTART_DELAY_MS));
    esp_restart();
}

// Runs the setup, over BLE or the serial console, until a Wi-Fi connection succeeds, then restarts.
static void run_setup(void)
{
    ESP_LOGI(TAG, "Entering setup mode");
    // The device restarts at the end of the setup, which releases the lock.
    esp_pm_lock_acquire(no_sleep_lock);
    ESP_ERROR_CHECK(provisioning_start(device_name, device_id, &settings));

    bool is_cancellable = settings_has_wifi(&settings) && settings_has_server(&settings);
    const char *cancel_hint = is_cancellable ? "Press Exit to cancel" : NULL;
    show_setup_screen("Waiting for connection", cancel_hint, EPD_REFRESH_FULL);
    xQueueReset(button_queue);

    char status[64];
    while (true) {
        button_event_t event;
        if (is_cancellable && xQueueReceive(button_queue, &event, 0) == pdTRUE && event.button == BUTTON_EXIT &&
            event.type == BUTTON_EVENT_PRESSED) {
            show_setup_screen("Cancelled. Restarting.", NULL, EPD_REFRESH_FAST);
            restart_after_delay();
        }

        settings_t request;
        if (!provisioning_wait_request(&request, 100)) {
            continue;
        }

        provisioning_set_state(PROVISIONING_STATE_CONNECTING, NULL);
        snprintf(status, sizeof(status), "Connecting to %s", request.ssid);
        show_setup_screen(status, NULL, EPD_REFRESH_FAST);
        esp_err_t result = network_connect(request.ssid, request.password, WIFI_CONNECT_TIMEOUT_MS);
        if (result != ESP_OK) {
            ESP_LOGW(TAG, "Wi-Fi connection failed: %s", esp_err_to_name(result));
            provisioning_set_state(PROVISIONING_STATE_FAILED, NULL);
            snprintf(status, sizeof(status), "Failed to connect to %s", request.ssid);
            show_setup_screen(status, cancel_hint, EPD_REFRESH_FAST);
            continue;
        }

        char ip_address[16];
        network_get_ip_address(ip_address, sizeof(ip_address));
        ESP_ERROR_CHECK(settings_save(&request));
        provisioning_set_state(PROVISIONING_STATE_CONNECTED, ip_address);
        snprintf(status, sizeof(status), "Connected as %s. Restarting.", ip_address);
        show_setup_screen(status, NULL, EPD_REFRESH_FAST);
        restart_after_delay();
    }
}

static bool ensure_connected(uint32_t timeout_ms)
{
    if (network_is_connected()) {
        return true;
    }
    return network_connect(settings.ssid, settings.password, timeout_ms) == ESP_OK;
}

static void load_cached_screen(void)
{
    size_t length = 0;
    if (cache_read(SCREEN_CACHE_KEY, (void **)&screen_body, &length) != ESP_OK) {
        screen_body = NULL;
        // NOTE: Without the screen, the server must send it again rather than answer that it has not changed.
        screen_client_forget_screen();
    }
}

// Loads the scripts of the screen with the data that the device fetched.
static void load_screen(void)
{
    screen_free(&screen);
    if (screen_body != NULL && screen_load(screen_body, &screen) != ESP_OK) {
        free(screen_body);
        screen_body = NULL;
        cache_erase(SCREEN_CACHE_KEY);
    }
    is_screen_loaded = true;
}

// Fetches the screen and the data of its widgets, and loads the screen again.
static void update_screen(void)
{
    screen_fetch_result_t result = {0};
    char *body = NULL;
    esp_err_t error = ESP_ERR_WIFI_NOT_CONNECT;
    if (ensure_connected(WIFI_RECONNECT_TIMEOUT_MS)) {
        error = screen_client_fetch(settings.server_url, device_id, device_name, &body, &result);
    }
    if (body != NULL) {
        free(screen_body);
        screen_body = body;
        cache_write(SCREEN_CACHE_KEY, screen_body, strlen(screen_body));
    }
    // NOTE: The clock is set before the data is fetched, since when the data is due again counts from it.
    if (network_is_connected() && !network_is_time_valid()) {
        network_wait_until_time_synced(TIME_SYNC_TIMEOUT_MS);
    }
    // The widgets fetch their data themselves, even while the server cannot be reached.
    if (screen_body != NULL && network_is_connected()) {
        screen_fetch_data(settings.server_url, screen_body);
    }
    // NOTE: Wi-Fi uses most of the power, so it is on only while the screen and the data are fetched.
    network_stop();
    load_screen();
    if (screen_body == NULL && error == ESP_OK) {
        error = ESP_ERR_INVALID_RESPONSE;
    }
    if (error == ESP_OK) {
        state.failure_count = 0;
        state.next_fetch = time(NULL) + result.refresh_after_seconds;
        return;
    }
    ESP_LOGW(TAG, "Failed to update the screen: %s", esp_err_to_name(error));
    state.failure_count++;
    state.has_wifi_failed = error == ESP_ERR_WIFI_NOT_CONNECT;
    // NOTE: Each try turns Wi-Fi on, so the tries are spread out while the server or Wi-Fi stays down.
    int retry_after = RETRY_AFTER_SECONDS;
    for (int failure = 1; failure < state.failure_count && retry_after < MAXIMUM_RETRY_AFTER_SECONDS; failure++) {
        retry_after *= 2;
    }
    if (retry_after > MAXIMUM_RETRY_AFTER_SECONDS) {
        retry_after = MAXIMUM_RETRY_AFTER_SECONDS;
    }
    state.next_fetch = time(NULL) + retry_after;
}

// Lets the chip sleep lightly whenever nothing runs, such as between the renders of each minute.
static void enable_light_sleep(void)
{
    esp_pm_config_t config = {
        .max_freq_mhz = CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ,
        .min_freq_mhz = 40,
        .light_sleep_enable = true,
    };
    ESP_ERROR_CHECK(esp_pm_configure(&config));
}

// Draws what the device shows now: the screen, with a bar when it could not fetch the screen, or why it has none yet.
// Returns false when there is nothing to show yet, which leaves the display as it is.
static bool render(void)
{
    canvas.rotation = screen_body == NULL ? CANVAS_ROTATION_0 : screen.rotation;
    if (screen_body == NULL) {
        if (state.failure_count < FAILURES_BEFORE_ERROR_SCREEN) {
            return false;
        }
        screens_render_message(&canvas, state.has_wifi_failed ? "Cannot connect to Wi-Fi" : "Cannot reach the server",
                               state.has_wifi_failed ? settings.ssid : settings.server_url,
                               "Hold Exit for 2 seconds to change the settings");
    } else if (screen.is_pairing) {
        screens_render_pairing(&canvas, screen.pairing_code, settings.server_url);
    } else if (!network_is_time_valid()) {
        screens_render_message(&canvas, "Waiting for the time", NULL, NULL);
    } else {
        screens_render_dashboard(&canvas, &screen, time(NULL));
    }
    // NOTE: The last screen stays while the device cannot fetch a new one, so a bar tells why it may be old.
    if (screen_body != NULL && state.failure_count > 0) {
        char message[SETTINGS_SERVER_URL_MAX_LENGTH + 64];
        if (canvas_is_portrait(canvas.rotation)) {
            snprintf(message, sizeof(message), "%s. Press Menu.", state.has_wifi_failed ? "No Wi-Fi" : "Offline");
        } else if (state.has_wifi_failed) {
            snprintf(message, sizeof(message), "Cannot connect to Wi-Fi %s. Press Menu to try again.", settings.ssid);
        } else {
            snprintf(message, sizeof(message), "Cannot reach %s. Press Menu to try again.", settings.server_url);
        }
        screens_draw_status_bar(&canvas, message);
    }
    return true;
}

// Shows the canvas unless the display already shows it.
static void show_if_changed(epd_refresh_mode_t mode)
{
    uint32_t crc = esp_rom_crc32_le(0, canvas.buffer, sizeof(canvas.buffer));
    bool rotation_changed = canvas.rotation != state.shown_rotation;
    if (!rotation_changed && state.has_shown && crc == state.shown_crc) {
        return;
    }
    if (rotation_changed) {
        ESP_LOGI(TAG, "Orientation changed to %d degrees, doing a full refresh", (int)canvas.rotation);
        mode = EPD_REFRESH_FULL;
    }
    show(mode);
    state.shown_crc = crc;
    state.shown_rotation = canvas.rotation;
    state.has_shown = true;
}

// How long to wait before the next render or fetch: until a slot of the screen is drawn again, such as a clock at
// the start of the next minute, or until the screen or a data is due.
static int64_t milliseconds_until_next_wake(void)
{
    if (screen_body != NULL && !network_is_time_valid()) {
        return TIME_WAIT_INTERVAL_MS;
    }
    struct timeval now;
    gettimeofday(&now, NULL);
    time_t next = state.next_fetch;
    time_t data_due = data_cache_next_due();
    if (data_due != 0 && data_due < next) {
        next = data_due;
    }
    if (screen_body != NULL && !screen.is_pairing) {
        time_t update = screen_next_update(&screen, now.tv_sec);
        if (update != 0 && update < next) {
            next = update;
        }
    }
    int64_t milliseconds = ((int64_t)next - now.tv_sec) * 1000 - now.tv_usec / 1000 + WAKE_MARGIN_MS;
    return milliseconds < 0 ? 0 : milliseconds;
}

static void hold_low(gpio_num_t pin)
{
    gpio_hold_dis(pin);
    gpio_reset_pin(pin);
    gpio_set_direction(pin, GPIO_MODE_OUTPUT);
    gpio_set_level(pin, 0);
    gpio_hold_en(pin);
}

// Sleeps deeply until the time passes or a button is pressed, and starts again from app_main.
static void sleep_deeply(int64_t milliseconds)
{
    ESP_LOGI(TAG, "Sleeping for %lld ms", milliseconds);
    if (is_epd_ready) {
        epd_hold_for_deep_sleep();
    }
    // NOTE: These pins have no pull on the board, so they are kept low to keep the LED and the slot off.
    hold_low(PIN_LED);
    hold_low(PIN_SD_POWER);
    gpio_deep_sleep_hold_en();
    ESP_ERROR_CHECK(buttons_enable_deep_sleep_wakeup());
    ESP_ERROR_CHECK(esp_sleep_enable_timer_wakeup((uint64_t)milliseconds * 1000));
    esp_deep_sleep_start();
}

static bool is_any_button_pressed(void)
{
    for (int button = BUTTON_MENU; button <= BUTTON_OK; button++) {
        if (buttons_is_pressed(button)) {
            return true;
        }
    }
    return false;
}

// Takes the next press, leaving out the press of the button that woke the chip, which already counted.
static bool receive_button(TickType_t ticks, button_event_t *event)
{
    while (xQueueReceive(button_queue, event, ticks) == pdTRUE) {
        if (event->button == held_woken_button && event->type == BUTTON_EVENT_PRESSED) {
            held_woken_button = NO_BUTTON;
            ticks = 0;
            continue;
        }
        return true;
    }
    // NOTE: A press is posted only while its button is held, so after the release there is no press to leave out.
    if (held_woken_button != NO_BUTTON && !buttons_is_pressed(held_woken_button)) {
        held_woken_button = NO_BUTTON;
    }
    return false;
}

static void *allocate_in_psram(size_t size)
{
    return heap_caps_malloc(size, MALLOC_CAP_SPIRAM);
}

// Does what a press asks.
static void handle_button(button_event_t event)
{
    if (event.button == BUTTON_EXIT && event.type == BUTTON_EVENT_LONG_PRESSED) {
        run_setup();
    } else if (event.button == BUTTON_MENU && event.type == BUTTON_EVENT_PRESSED) {
        // Fetches the screen and the data now, and redraws it even when it has not changed.
        screen_client_forget_screen();
        data_cache_expire();
        state.next_fetch = 0;
        state.has_shown = false;
    }
}

// NOTE: The device sleeps deeply between renders and fetches, so each wake starts here: it fetches what is due,
// draws, shows the screen when it changed, and sleeps again. The cache in flash and RTC memory keep what it needs.
void app_main(void)
{
    // NOTE: The trees of the screen and of the data are large, so cJSON keeps them in PSRAM.
    cJSON_InitHooks(&(cJSON_Hooks){.malloc_fn = allocate_in_psram, .free_fn = free});
    ESP_ERROR_CHECK(settings_init());
    ESP_ERROR_CHECK(settings_load(&settings));
    ESP_ERROR_CHECK(esp_pm_lock_create(ESP_PM_NO_LIGHT_SLEEP, 0, "setup", &no_sleep_lock));
    enable_light_sleep();

    button_queue = xQueueCreate(8, sizeof(button_event_t));
    ESP_ERROR_CHECK(buttons_start(button_queue));

    load_device_identity();
    bool is_woken = !(esp_sleep_get_wakeup_causes() & BIT(ESP_SLEEP_WAKEUP_UNDEFINED));
    ESP_LOGI(TAG, "Device %s (%s)%s", device_name, device_id, is_woken ? "" : ", started");

    if (!is_woken && buttons_is_pressed(BUTTON_MENU)) {
        test_mode_run(&canvas, button_queue);
    }
    if (!settings_has_wifi(&settings) || !settings_has_server(&settings) ||
        (!is_woken && buttons_is_pressed(BUTTON_EXIT))) {
        run_setup();
    }

    ESP_ERROR_CHECK(cache_init());
    load_cached_screen();
    data_cache_load();
    images_load();

    // NOTE: A partial refresh needs the image that the panel shows, which its RAM keeps while the chip sleeps deeply.
    // After a reset, the periodic full refresh comes first, since the RTC memory that times it is cleared.
#if CONFIG_DASHBOARD_PARTIAL_REFRESH
    epd_refresh_mode_t change_mode = EPD_REFRESH_PARTIAL;
#else
    epd_refresh_mode_t change_mode = EPD_REFRESH_FAST;
#endif
    epd_refresh_mode_t mode = is_woken ? change_mode : EPD_REFRESH_FULL;
    if (!is_woken) {
        state.has_shown = false;
    }
    // NOTE: A press that woke the chip may end before the buttons are read, so it counts here.
    button_t woken_button;
    if (buttons_woke_up(&woken_button)) {
        if (buttons_is_pressed(woken_button)) {
            held_woken_button = woken_button;
        }
        handle_button((button_event_t){.button = woken_button, .type = BUTTON_EVENT_PRESSED});
    }

    while (true) {
        time_t now = time(NULL);
        time_t data_due = data_cache_next_due();
        if (now >= state.next_fetch || (data_due != 0 && now >= data_due)) {
            update_screen();
        } else if (!is_screen_loaded) {
            load_screen();
        }
        if (render()) {
            show_if_changed(mode);
            mode = change_mode;
        }

        button_event_t event;
        if (receive_button(0, &event)) {
            handle_button(event);
            continue;
        }
        if (is_any_button_pressed()) {
            // NOTE: A held button would wake the chip at once, so the device waits for its press or release.
            if (receive_button(pdMS_TO_TICKS(BUTTON_RELEASE_POLL_MS), &event)) {
                handle_button(event);
            }
            continue;
        }
        int64_t wait_ms = milliseconds_until_next_wake();
        if (wait_ms > STAY_AWAKE_MS) {
            sleep_deeply(wait_ms);
        }
        if (receive_button(pdMS_TO_TICKS(wait_ms), &event)) {
            handle_button(event);
        }
    }
}
