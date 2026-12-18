#include "cache.h"

#include <stdlib.h>

#include "esp_check.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "nvs.h"
#include "nvs_flash.h"

#define PARTITION "cache"
#define NAMESPACE "cache"

static const char *TAG = "cache";

static nvs_handle_t handle;
static bool is_open;

esp_err_t cache_init(void)
{
    esp_err_t error = nvs_flash_init_partition(PARTITION);
    if (error == ESP_ERR_NVS_NO_FREE_PAGES || error == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "Erasing the cache: %s", esp_err_to_name(error));
        ESP_RETURN_ON_ERROR(nvs_flash_erase_partition(PARTITION), TAG, "Failed to erase the cache");
        error = nvs_flash_init_partition(PARTITION);
    }
    ESP_RETURN_ON_ERROR(error, TAG, "Failed to initialize the cache");
    ESP_RETURN_ON_ERROR(nvs_open_from_partition(PARTITION, NAMESPACE, NVS_READWRITE, &handle), TAG,
                        "Failed to open the cache");
    is_open = true;
    return ESP_OK;
}

esp_err_t cache_read(const char *key, void **value, size_t *length)
{
    ESP_RETURN_ON_FALSE(is_open, ESP_ERR_INVALID_STATE, TAG, "The cache is not open");
    size_t size = 0;
    esp_err_t error = nvs_get_blob(handle, key, NULL, &size);
    if (error != ESP_OK) {
        return error;
    }
    char *buffer = heap_caps_malloc(size + 1, MALLOC_CAP_SPIRAM);
    ESP_RETURN_ON_FALSE(buffer != NULL, ESP_ERR_NO_MEM, TAG, "Out of memory for %s", key);
    error = nvs_get_blob(handle, key, buffer, &size);
    if (error != ESP_OK) {
        free(buffer);
        return error;
    }
    buffer[size] = '\0';
    *value = buffer;
    *length = size;
    return ESP_OK;
}

esp_err_t cache_write(const char *key, const void *value, size_t length)
{
    ESP_RETURN_ON_FALSE(is_open, ESP_ERR_INVALID_STATE, TAG, "The cache is not open");
    esp_err_t error = nvs_set_blob(handle, key, value, length);
    if (error == ESP_OK) {
        error = nvs_commit(handle);
    }
    if (error != ESP_OK) {
        ESP_LOGW(TAG, "Failed to keep %s: %s", key, esp_err_to_name(error));
    }
    return error;
}

void cache_erase(const char *key)
{
    if (is_open && nvs_erase_key(handle, key) == ESP_OK) {
        nvs_commit(handle);
    }
}
