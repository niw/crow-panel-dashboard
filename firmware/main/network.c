#include "network.h"

#include <stdio.h>
#include <string.h>
#include <time.h>

#include "esp_attr.h"
#include "esp_check.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_netif_sntp.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"

#define CONNECTED_BIT BIT0
#define FAILED_BIT BIT1
#define DISCONNECTED_BIT BIT2
#define MAX_CONNECT_ATTEMPTS 5
#define DISCONNECT_TIMEOUT_MS 1000
#define HINTED_CONNECT_TIMEOUT_MS 5000
// 2026-01-01T00:00:00Z
#define MINIMUM_VALID_TIME 1767225600

static const char *TAG = "network";

static EventGroupHandle_t event_group;
static esp_netif_t *station_netif;
static int connect_attempts;
static bool keeps_connection;
static volatile bool is_disconnecting;
static bool is_started;
// Whether Wi-Fi has connected or tried to since it started, which needs a disconnect before connecting again.
static bool has_connection;

// The access point that the device last joined, which lasts through deep sleep.
typedef struct {
    char ssid[33];
    uint8_t bssid[6];
    uint8_t channel;
} access_point_t;

static RTC_DATA_ATTR access_point_t last_access_point;

static void handle_event(void *argument, esp_event_base_t base, int32_t event_id, void *event_data)
{
    if (base == WIFI_EVENT && event_id == WIFI_EVENT_STA_DISCONNECTED) {
        const wifi_event_sta_disconnected_t *event = event_data;
        xEventGroupClearBits(event_group, CONNECTED_BIT);
        xEventGroupSetBits(event_group, DISCONNECTED_BIT);
        if (is_disconnecting) {
            return;
        }
        if (keeps_connection) {
            ESP_LOGW(TAG, "Disconnected (reason %d). Reconnecting.", event->reason);
            esp_wifi_connect();
        } else if (++connect_attempts < MAX_CONNECT_ATTEMPTS) {
            ESP_LOGW(TAG, "Connection failed (reason %d), attempt %d", event->reason, connect_attempts);
            esp_wifi_connect();
        } else {
            ESP_LOGE(TAG, "Connection failed (reason %d)", event->reason);
            xEventGroupSetBits(event_group, FAILED_BIT);
        }
    } else if (base == IP_EVENT && event_id == IP_EVENT_STA_GOT_IP) {
        const ip_event_got_ip_t *event = event_data;
        ESP_LOGI(TAG, "Got IP address " IPSTR, IP2STR(&event->ip_info.ip));
        keeps_connection = true;
        xEventGroupSetBits(event_group, CONNECTED_BIT);
    }
}

static esp_err_t initialize(void)
{
    event_group = xEventGroupCreate();
    ESP_RETURN_ON_FALSE(event_group != NULL, ESP_ERR_NO_MEM, TAG, "Failed to create the event group");

    ESP_RETURN_ON_ERROR(esp_netif_init(), TAG, "Failed to initialize netif");
    ESP_RETURN_ON_ERROR(esp_event_loop_create_default(), TAG, "Failed to create the event loop");
    station_netif = esp_netif_create_default_wifi_sta();

    wifi_init_config_t config = WIFI_INIT_CONFIG_DEFAULT();
    ESP_RETURN_ON_ERROR(esp_wifi_init(&config), TAG, "Failed to initialize Wi-Fi");
    ESP_RETURN_ON_ERROR(esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, handle_event, NULL), TAG,
                        "Failed to register the Wi-Fi handler");
    ESP_RETURN_ON_ERROR(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, handle_event, NULL), TAG,
                        "Failed to register the IP handler");
    // The credentials are kept in our own settings.
    ESP_RETURN_ON_ERROR(esp_wifi_set_storage(WIFI_STORAGE_RAM), TAG, "Failed to set the storage");
    ESP_RETURN_ON_ERROR(esp_wifi_set_mode(WIFI_MODE_STA), TAG, "Failed to set the mode");
    ESP_RETURN_ON_ERROR(esp_wifi_start(), TAG, "Failed to start Wi-Fi");
    is_started = true;
    esp_sntp_config_t sntp_config = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
    esp_netif_sntp_init(&sntp_config);
    return ESP_OK;
}

// NOTE: Wi-Fi starts only when the device connects, so that a wake that only draws does not spend time on it.
static esp_err_t ensure_initialized(void)
{
    if (event_group != NULL) {
        return ESP_OK;
    }
    return initialize();
}

void network_stop(void)
{
    if (!is_started) {
        return;
    }
    is_disconnecting = true;
    keeps_connection = false;
    esp_wifi_stop();
    xEventGroupClearBits(event_group, CONNECTED_BIT);
    is_started = false;
    has_connection = false;
    ESP_LOGI(TAG, "Stopped Wi-Fi");
}

// Connects to the network once, to the access point of the hint when there is one.
static esp_err_t attempt_connection(const char *ssid, const char *password, const access_point_t *hint,
                                    uint32_t timeout_ms)
{
    // Drop any existing or in-progress connection first. Otherwise the disconnect event
    // triggers a reconnect that races with the connection started below.
    is_disconnecting = true;
    if (has_connection) {
        xEventGroupClearBits(event_group, DISCONNECTED_BIT);
        if (esp_wifi_disconnect() == ESP_OK) {
            xEventGroupWaitBits(event_group, DISCONNECTED_BIT, pdFALSE, pdFALSE,
                                pdMS_TO_TICKS(DISCONNECT_TIMEOUT_MS));
        }
    }
    keeps_connection = false;
    connect_attempts = 0;
    xEventGroupClearBits(event_group, CONNECTED_BIT | FAILED_BIT);
    is_disconnecting = false;

    wifi_config_t config = {0};
    strlcpy((char *)config.sta.ssid, ssid, sizeof(config.sta.ssid));
    strlcpy((char *)config.sta.password, password, sizeof(config.sta.password));
    config.sta.threshold.authmode = password[0] == '\0' ? WIFI_AUTH_OPEN : WIFI_AUTH_WPA2_PSK;
    config.sta.sae_pwe_h2e = WPA3_SAE_PWE_BOTH;
    if (hint != NULL) {
        config.sta.channel = hint->channel;
        config.sta.bssid_set = true;
        memcpy(config.sta.bssid, hint->bssid, sizeof(config.sta.bssid));
    }
    ESP_RETURN_ON_ERROR(esp_wifi_set_config(WIFI_IF_STA, &config), TAG, "Failed to set the config");

    ESP_LOGI(TAG, "Connecting to %s%s", ssid, hint != NULL ? " on its last channel" : "");
    ESP_RETURN_ON_ERROR(esp_wifi_connect(), TAG, "Failed to start connecting");
    has_connection = true;

    EventBits_t bits =
        xEventGroupWaitBits(event_group, CONNECTED_BIT | FAILED_BIT, pdFALSE, pdFALSE, pdMS_TO_TICKS(timeout_ms));
    if (bits & CONNECTED_BIT) {
        return ESP_OK;
    }
    // Stop retrying so that a later attempt starts from a clean state.
    is_disconnecting = true;
    esp_wifi_disconnect();
    return (bits & FAILED_BIT) ? ESP_FAIL : ESP_ERR_TIMEOUT;
}

esp_err_t network_connect(const char *ssid, const char *password, uint32_t timeout_ms)
{
    ESP_RETURN_ON_ERROR(ensure_initialized(), TAG, "Failed to initialize Wi-Fi");
    if (!is_started) {
        ESP_RETURN_ON_ERROR(esp_wifi_start(), TAG, "Failed to start Wi-Fi");
        is_started = true;
    }
    // NOTE: The access point that the device last joined skips the scan of every channel. When it no longer works,
    // such as after the router changes its channel, the device scans again.
    esp_err_t error = ESP_FAIL;
    bool has_hint = strcmp(last_access_point.ssid, ssid) == 0 && last_access_point.channel != 0;
    if (has_hint) {
        error = attempt_connection(ssid, password, &last_access_point, HINTED_CONNECT_TIMEOUT_MS);
    }
    if (error != ESP_OK) {
        error = attempt_connection(ssid, password, NULL, timeout_ms);
    }
    if (error != ESP_OK) {
        memset(&last_access_point, 0, sizeof(last_access_point));
        return error;
    }
    wifi_ap_record_t record;
    if (esp_wifi_sta_get_ap_info(&record) == ESP_OK) {
        strlcpy(last_access_point.ssid, ssid, sizeof(last_access_point.ssid));
        last_access_point.channel = record.primary;
        memcpy(last_access_point.bssid, record.bssid, sizeof(last_access_point.bssid));
    }
    // NOTE: Wi-Fi is off between fetches, so the clock is set again whenever it connects.
    esp_netif_sntp_start();
    return ESP_OK;
}

bool network_is_connected(void)
{
    return event_group != NULL && (xEventGroupGetBits(event_group) & CONNECTED_BIT);
}

void network_get_ip_address(char *buffer, size_t size)
{
    esp_netif_ip_info_t info;
    if (!network_is_connected() || esp_netif_get_ip_info(station_netif, &info) != ESP_OK) {
        buffer[0] = '\0';
        return;
    }
    snprintf(buffer, size, IPSTR, IP2STR(&info.ip));
}

bool network_wait_until_time_synced(int timeout_ms)
{
    return event_group != NULL && esp_netif_sntp_sync_wait(pdMS_TO_TICKS(timeout_ms)) == ESP_OK;
}

bool network_is_time_valid(void)
{
    // NOTE: Before SNTP sets it, the clock starts from 1970.
    return time(NULL) >= MINIMUM_VALID_TIME;
}
