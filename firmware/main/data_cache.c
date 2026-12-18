#include "data_cache.h"

#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cache.h"
#include "esp_attr.h"
#include "esp_check.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_rom_crc.h"
#include "http_fetch.h"

#define MAXIMUM_ENTRIES 16
// The largest response body, as MAX_DATA_SIZE in web/shared/screen.ts.
#define MAXIMUM_DATA_SIZE (256 * 1024)
#define FETCH_TIMEOUT_MS 10000
// A URL that failed is tried again after this, or after its refresh when that is sooner.
#define RETRY_AFTER_SECONDS (5 * 60)

static const char *TAG = "data_cache";

typedef struct {
    char *url;
    // The response body, or NULL until it loads.
    char *body;
    bool is_used;
} entry_t;

// When each entry is due, by the CRC of its URL, so that a failed fetch is not tried again at every wake.
typedef struct {
    uint32_t url_crc;
    time_t due;
} due_t;

static entry_t entries[MAXIMUM_ENTRIES];
static RTC_DATA_ATTR due_t dues[MAXIMUM_ENTRIES];

static uint32_t crc_of(const char *text)
{
    return esp_rom_crc32_le(0, (const uint8_t *)text, strlen(text));
}

static void key_of(int index, char *key, size_t size)
{
    snprintf(key, size, "data%d", index);
}

static int find_entry(const char *url)
{
    for (int index = 0; index < MAXIMUM_ENTRIES; index++) {
        if (entries[index].url != NULL && strcmp(entries[index].url, url) == 0) {
            return index;
        }
    }
    return -1;
}

static void free_entry(int index)
{
    free(entries[index].url);
    free(entries[index].body);
    memset(&entries[index], 0, sizeof(entries[index]));
    memset(&dues[index], 0, sizeof(dues[index]));
    char key[16];
    key_of(index, key, sizeof(key));
    cache_erase(key);
}

// The cache keeps each entry as its URL, a NUL, and its response body.
static void keep_entry(int index)
{
    size_t url_length = strlen(entries[index].url) + 1;
    size_t body_length = strlen(entries[index].body);
    char *value = malloc(url_length + body_length);
    if (value == NULL) {
        return;
    }
    memcpy(value, entries[index].url, url_length);
    memcpy(value + url_length, entries[index].body, body_length);
    char key[16];
    key_of(index, key, sizeof(key));
    cache_write(key, value, url_length + body_length);
    free(value);
}

static esp_err_t fetch(const char *url, char **body)
{
    esp_http_client_config_t config = {
        .url = url,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .timeout_ms = FETCH_TIMEOUT_MS,
    };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    ESP_RETURN_ON_FALSE(client != NULL, ESP_FAIL, TAG, "Failed to create the HTTP client");
    int status = 0;
    esp_err_t error = http_open(client, &status);
    if (error == ESP_OK) {
        if (status == 200) {
            error = http_read_body(client, MAXIMUM_DATA_SIZE, body);
        } else {
            ESP_LOGW(TAG, "%s returned status %d", url, status);
            error = ESP_FAIL;
        }
    } else {
        ESP_LOGW(TAG, "Failed to connect to %s: %s", url, esp_err_to_name(error));
    }
    esp_http_client_cleanup(client);
    return error;
}

void data_cache_load(void)
{
    for (int index = 0; index < MAXIMUM_ENTRIES; index++) {
        char key[16];
        key_of(index, key, sizeof(key));
        char *value = NULL;
        size_t length = 0;
        if (cache_read(key, (void **)&value, &length) != ESP_OK) {
            continue;
        }
        size_t url_length = strnlen(value, length);
        if (url_length == length) {
            free(value);
            cache_erase(key);
            continue;
        }
        entries[index].url = strdup(value);
        entries[index].body = strdup(value + url_length + 1);
        free(value);
        if (entries[index].url == NULL || entries[index].body == NULL) {
            free_entry(index);
            continue;
        }
        // NOTE: After a reset, RTC memory no longer tells when the entry is due, so it is due now.
        if (dues[index].url_crc != crc_of(entries[index].url)) {
            dues[index] = (due_t){.url_crc = crc_of(entries[index].url), .due = 0};
        }
    }
}

void data_cache_begin(void)
{
    for (int index = 0; index < MAXIMUM_ENTRIES; index++) {
        entries[index].is_used = false;
    }
}

void data_cache_use(const char *url, int refresh_seconds)
{
    int index = find_entry(url);
    if (index < 0) {
        for (int candidate = 0; index < 0 && candidate < MAXIMUM_ENTRIES; candidate++) {
            if (entries[candidate].url == NULL) {
                index = candidate;
            }
        }
        if (index < 0) {
            ESP_LOGW(TAG, "Too many data URLs to fetch %s", url);
            return;
        }
        entries[index].url = strdup(url);
        if (entries[index].url == NULL) {
            return;
        }
        dues[index] = (due_t){.url_crc = crc_of(url), .due = 0};
    }
    entry_t *entry = &entries[index];
    entry->is_used = true;
    time_t now = time(NULL);
    if (entry->body != NULL && now < dues[index].due) {
        return;
    }
    char *body = NULL;
    if (fetch(url, &body) == ESP_OK) {
        ESP_LOGI(TAG, "Fetched %u bytes from %s", (unsigned)strlen(body), url);
        bool is_changed = entry->body == NULL || strcmp(entry->body, body) != 0;
        free(entry->body);
        entry->body = body;
        dues[index].due = now + refresh_seconds;
        // NOTE: An unchanged response is not written again, to spare the flash.
        if (is_changed) {
            keep_entry(index);
        }
    } else {
        // Keeps the last response, if any, until the URL works again.
        int retry_seconds = refresh_seconds < RETRY_AFTER_SECONDS ? refresh_seconds : RETRY_AFTER_SECONDS;
        dues[index].due = now + retry_seconds;
    }
}

void data_cache_expire(void)
{
    for (int index = 0; index < MAXIMUM_ENTRIES; index++) {
        dues[index].due = 0;
    }
}

void data_cache_end(void)
{
    for (int index = 0; index < MAXIMUM_ENTRIES; index++) {
        if (entries[index].url != NULL && !entries[index].is_used) {
            free_entry(index);
        }
    }
}

const char *data_cache_get(const char *url)
{
    int index = find_entry(url);
    return index < 0 ? NULL : entries[index].body;
}

time_t data_cache_next_due(void)
{
    time_t next = 0;
    for (int index = 0; index < MAXIMUM_ENTRIES; index++) {
        if (entries[index].url != NULL && (next == 0 || dues[index].due < next)) {
            next = dues[index].due;
        }
    }
    return next;
}
