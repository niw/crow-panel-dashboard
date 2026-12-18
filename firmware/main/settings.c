#include "settings.h"

#include <string.h>

#include "esp_check.h"
#include "esp_log.h"
#include "nvs.h"
#include "nvs_flash.h"

#define NAMESPACE "dashboard"

static const char *TAG = "settings";

esp_err_t settings_init(void)
{
    esp_err_t result = nvs_flash_init();
    if (result == ESP_ERR_NVS_NO_FREE_PAGES || result == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "Erasing NVS: %s", esp_err_to_name(result));
        ESP_RETURN_ON_ERROR(nvs_flash_erase(), TAG, "Failed to erase NVS");
        result = nvs_flash_init();
    }
    return result;
}

static void load_string(nvs_handle_t handle, const char *key, char *value, size_t size)
{
    size_t length = size;
    if (nvs_get_str(handle, key, value, &length) != ESP_OK) {
        value[0] = '\0';
    }
}

esp_err_t settings_load(settings_t *settings)
{
    memset(settings, 0, sizeof(*settings));

    nvs_handle_t handle;
    esp_err_t result = nvs_open(NAMESPACE, NVS_READONLY, &handle);
    if (result == ESP_ERR_NVS_NOT_FOUND) {
        return ESP_OK;
    }
    ESP_RETURN_ON_ERROR(result, TAG, "Failed to open NVS");

    load_string(handle, "ssid", settings->ssid, sizeof(settings->ssid));
    load_string(handle, "password", settings->password, sizeof(settings->password));
    load_string(handle, "server_url", settings->server_url, sizeof(settings->server_url));
    nvs_close(handle);
    return ESP_OK;
}

esp_err_t settings_save(const settings_t *settings)
{
    nvs_handle_t handle;
    ESP_RETURN_ON_ERROR(nvs_open(NAMESPACE, NVS_READWRITE, &handle), TAG, "Failed to open NVS");

    esp_err_t result = nvs_set_str(handle, "ssid", settings->ssid);
    if (result == ESP_OK) {
        result = nvs_set_str(handle, "password", settings->password);
    }
    if (result == ESP_OK) {
        result = nvs_set_str(handle, "server_url", settings->server_url);
    }
    if (result == ESP_OK) {
        result = nvs_commit(handle);
    }
    nvs_close(handle);
    return result;
}

bool settings_has_wifi(const settings_t *settings)
{
    return settings->ssid[0] != '\0';
}

bool settings_has_server(const settings_t *settings)
{
    return settings->server_url[0] != '\0';
}
