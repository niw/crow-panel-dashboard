#include "images.h"

#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cache.h"
#include "canvas.h"
#include "esp_check.h"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "http_fetch.h"

#define MAXIMUM_IMAGES 64
#define ID_SIZE 40
#define FETCH_TIMEOUT_MS 10000

static const char *TAG = "images";

typedef struct {
    char id[ID_SIZE];
    int64_t version;
    image_t image;
    bool is_used;
} entry_t;

static entry_t entries[MAXIMUM_IMAGES];

static entry_t *find_entry(const char *id)
{
    for (int index = 0; index < MAXIMUM_IMAGES; index++) {
        if (entries[index].id[0] != '\0' && strcmp(entries[index].id, id) == 0) {
            return &entries[index];
        }
    }
    return NULL;
}

// The cache keeps each image as this header, and its pixels after it.
typedef struct {
    char id[ID_SIZE];
    int64_t version;
    int32_t width;
    int32_t height;
} cached_header_t;

static size_t pixels_size(int width, int height)
{
    return (size_t)((width + 7) / 8) * height;
}

// Matches isValidBitmapSize in web/shared/bitmap.ts.
static bool is_valid_size(int width, int height)
{
    return width >= 1 && height >= 1 && width <= CANVAS_WIDTH && height <= CANVAS_WIDTH &&
           (width <= CANVAS_HEIGHT || height <= CANVAS_HEIGHT);
}

static void key_of(const entry_t *entry, char *key, size_t size)
{
    snprintf(key, size, "image%d", (int)(entry - entries));
}

static void free_entry(entry_t *entry)
{
    char key[16];
    key_of(entry, key, sizeof(key));
    cache_erase(key);
    free((void *)entry->image.pixels);
    memset(entry, 0, sizeof(*entry));
}

static void keep_entry(const entry_t *entry)
{
    size_t size = pixels_size(entry->image.width, entry->image.height);
    uint8_t *value = malloc(sizeof(cached_header_t) + size);
    if (value == NULL) {
        return;
    }
    cached_header_t header = {
        .version = entry->version,
        .width = entry->image.width,
        .height = entry->image.height,
    };
    strlcpy(header.id, entry->id, sizeof(header.id));
    memcpy(value, &header, sizeof(header));
    memcpy(value + sizeof(header), entry->image.pixels, size);
    char key[16];
    key_of(entry, key, sizeof(key));
    cache_write(key, value, sizeof(header) + size);
    free(value);
}

void images_load(void)
{
    for (int index = 0; index < MAXIMUM_IMAGES; index++) {
        char key[16];
        key_of(&entries[index], key, sizeof(key));
        uint8_t *value = NULL;
        size_t length = 0;
        if (cache_read(key, (void **)&value, &length) != ESP_OK) {
            continue;
        }
        cached_header_t header;
        bool is_valid = length >= sizeof(header);
        if (is_valid) {
            memcpy(&header, value, sizeof(header));
            header.id[ID_SIZE - 1] = '\0';
            is_valid = is_valid_size(header.width, header.height) &&
                       length == sizeof(header) + pixels_size(header.width, header.height);
        }
        if (!is_valid) {
            free(value);
            cache_erase(key);
            continue;
        }
        uint8_t *pixels = heap_caps_malloc(length - sizeof(header), MALLOC_CAP_SPIRAM);
        if (pixels != NULL) {
            memcpy(pixels, value + sizeof(header), length - sizeof(header));
            strlcpy(entries[index].id, header.id, sizeof(entries[index].id));
            entries[index].version = header.version;
            entries[index].image = (image_t){.width = header.width, .height = header.height, .pixels = pixels};
        }
        free(value);
    }
}

// Reads exactly `size` bytes of pixels.
static esp_err_t fetch(const char *url, size_t size, uint8_t **pixels)
{
    esp_http_client_config_t config = {
        .url = url,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .timeout_ms = FETCH_TIMEOUT_MS,
    };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    ESP_RETURN_ON_FALSE(client != NULL, ESP_FAIL, TAG, "Failed to create the HTTP client");
    uint8_t *buffer = NULL;
    int status = 0;
    esp_err_t error = http_open(client, &status);
    if (error != ESP_OK) {
        ESP_LOGW(TAG, "Failed to connect to %s: %s", url, esp_err_to_name(error));
        goto cleanup;
    }
    if (status != 200) {
        ESP_LOGW(TAG, "%s returned status %d", url, status);
        error = ESP_FAIL;
        goto cleanup;
    }
    buffer = heap_caps_malloc(size, MALLOC_CAP_SPIRAM);
    if (buffer == NULL) {
        ESP_LOGW(TAG, "Out of memory for an image of %u bytes", (unsigned)size);
        error = ESP_ERR_NO_MEM;
        goto cleanup;
    }
    size_t length = 0;
    while (length < size) {
        int read = esp_http_client_read(client, (char *)buffer + length, size - length);
        if (read <= 0) {
            break;
        }
        length += read;
    }
    if (length != size) {
        ESP_LOGW(TAG, "%s has %u bytes rather than %u", url, (unsigned)length, (unsigned)size);
        error = ESP_ERR_INVALID_SIZE;
        goto cleanup;
    }
    *pixels = buffer;
    buffer = NULL;

cleanup:
    free(buffer);
    esp_http_client_cleanup(client);
    return error;
}

void images_begin(void)
{
    for (int index = 0; index < MAXIMUM_IMAGES; index++) {
        entries[index].is_used = false;
    }
}

void images_use(const char *server_url, const char *id, int width, int height, int64_t version)
{
    if (strlen(id) >= ID_SIZE || !is_valid_size(width, height)) {
        ESP_LOGW(TAG, "Invalid image %s", id);
        return;
    }
    entry_t *entry = find_entry(id);
    if (entry != NULL) {
        entry->is_used = true;
        if (entry->version == version && entry->image.width == width && entry->image.height == height) {
            return;
        }
    }

    char url[256];
    size_t base_length = strlen(server_url);
    while (base_length > 0 && server_url[base_length - 1] == '/') {
        base_length--;
    }
    snprintf(url, sizeof(url), "%.*s/api/images/%s/bitmap", (int)base_length, server_url, id);
    size_t size = pixels_size(width, height);
    uint8_t *pixels = NULL;
    if (fetch(url, size, &pixels) != ESP_OK) {
        // Keeps the last version, if any, until the new one loads.
        return;
    }
    if (entry == NULL) {
        for (int index = 0; entry == NULL && index < MAXIMUM_IMAGES; index++) {
            if (entries[index].id[0] == '\0') {
                entry = &entries[index];
            }
        }
        if (entry == NULL) {
            ESP_LOGW(TAG, "Too many images to keep %s", id);
            free(pixels);
            return;
        }
        strlcpy(entry->id, id, sizeof(entry->id));
    } else {
        free((void *)entry->image.pixels);
    }
    entry->version = version;
    entry->image = (image_t){.width = width, .height = height, .pixels = pixels};
    entry->is_used = true;
    keep_entry(entry);
    ESP_LOGI(TAG, "Fetched the image %s of %d x %d", id, width, height);
}

void images_end(void)
{
    for (int index = 0; index < MAXIMUM_IMAGES; index++) {
        if (entries[index].id[0] != '\0' && !entries[index].is_used) {
            free_entry(&entries[index]);
        }
    }
}

const image_t *images_find(const char *id)
{
    entry_t *entry = find_entry(id);
    return entry == NULL ? NULL : &entry->image;
}
