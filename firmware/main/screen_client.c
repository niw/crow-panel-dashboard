#include "screen_client.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#include "cJSON.h"
#include "data_cache.h"
#include "esp_attr.h"
#include "esp_check.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "firmware_info.h"
#include "http_fetch.h"
#include "images.h"
#include "xml_data.h"

#define DEFAULT_REFRESH_AFTER_SECONDS (15 * 60)
#define MINIMUM_REFRESH_AFTER_SECONDS 5
#define MAXIMUM_REFRESH_AFTER_SECONDS (60 * 60)
#define ENTITY_TAG_MAX_LENGTH 80
#define MAXIMUM_BODY_SIZE (256 * 1024)
// As MINIMUM_DATA_REFRESH_SECONDS in web/shared/widget-definition.ts.
#define MINIMUM_DATA_REFRESH_SECONDS (5 * 60)
// As MINIMUM_UPDATE_SECONDS in web/shared/widget-definition.ts.
#define MINIMUM_UPDATE_SECONDS 5

static const char *TAG = "screen_client";

// ETag of the screen that the device shows, which lasts through deep sleep, sent back so that the server can answer 304 when nothing changed.
static RTC_DATA_ATTR char last_entity_tag[ENTITY_TAG_MAX_LENGTH];

typedef struct {
    char entity_tag[ENTITY_TAG_MAX_LENGTH];
    int refresh_after_seconds;
} response_headers_t;

static esp_err_t handle_event(esp_http_client_event_t *event)
{
    response_headers_t *headers = event->user_data;
    if (event->event_id != HTTP_EVENT_ON_HEADER) {
        return ESP_OK;
    }
    if (strcasecmp(event->header_key, "ETag") == 0) {
        strlcpy(headers->entity_tag, event->header_value, sizeof(headers->entity_tag));
    } else if (strcasecmp(event->header_key, "X-Refresh-After") == 0) {
        headers->refresh_after_seconds = atoi(event->header_value);
    }
    return ESP_OK;
}

static int clamp_refresh_after(int seconds)
{
    if (seconds <= 0) {
        return DEFAULT_REFRESH_AFTER_SECONDS;
    }
    if (seconds < MINIMUM_REFRESH_AFTER_SECONDS) {
        return MINIMUM_REFRESH_AFTER_SECONDS;
    }
    return seconds > MAXIMUM_REFRESH_AFTER_SECONDS ? MAXIMUM_REFRESH_AFTER_SECONDS : seconds;
}

static int clamp_int(double value, int minimum, int maximum)
{
    return value < minimum ? minimum : value > maximum ? maximum : (int)value;
}

static void parse_string(const cJSON *json, char *value, size_t size)
{
    const char *string = cJSON_GetStringValue(json);
    strlcpy(value, string == NULL ? "" : string, size);
}

// The URL of the source: the one that the server made from the settings, or else the one that the script's function
// makes into `buffer`. Returns NULL when there is none, and `error` tells why when the script failed to make it.
static const char *source_url(const cJSON *source, script_t *script, char *buffer, char *error, size_t error_size)
{
    const char *url = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(source, "url"));
    if (url != NULL) {
        return url;
    }
    const char *name = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(source, "name"));
    if (name == NULL || script == NULL || script_data_url(script, name, buffer, error, error_size) != ESP_OK) {
        return NULL;
    }
    return buffer;
}

static bool has_url_function(const cJSON *sources)
{
    const cJSON *source;
    cJSON_ArrayForEach(source, sources)
    {
        if (cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(source, "url")) == NULL) {
            return true;
        }
    }
    return false;
}

// Loads the script of the slot with its images and settings, or returns NULL with `error` telling why.
static script_t *load_slot_script(const cJSON *json, int index, char *error, size_t error_size)
{
    const char *source = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json, "script"));
    if (source == NULL) {
        return NULL;
    }
    // NOTE: The chunk name matches the preview's, so that errors read the same.
    char name[24];
    snprintf(name, sizeof(name), "slot %d", index + 1);
    script_t *script = NULL;
    if (script_load(source, strlen(source), name, cJSON_GetObjectItemCaseSensitive(json, "widgetImages"),
                    cJSON_GetObjectItemCaseSensitive(json, "settings"),
                    cJSON_GetObjectItemCaseSensitive(json, "locationUtcOffsets"), &script, error, error_size) != ESP_OK) {
        ESP_LOGW(TAG, "Failed to load the script of %s: %s", name, error);
        return NULL;
    }
    return script;
}

// Gives the script the data of the slot by name, from the documents that the device fetched, or nil when the widget
// has no data. A URL that has not loaded is left out. Fails when the script fails to make a URL.
static esp_err_t set_slot_data(const cJSON *sources, script_t *script, char *error, size_t error_size)
{
    if (!cJSON_IsArray(sources)) {
        return script_set_data(script, NULL, error, error_size);
    }
    cJSON *data = cJSON_CreateObject();
    char *buffer = malloc(SCRIPT_MAXIMUM_URL_LENGTH + 1);
    if (data == NULL || buffer == NULL) {
        cJSON_Delete(data);
        free(buffer);
        snprintf(error, error_size, "not enough memory");
        return ESP_ERR_NO_MEM;
    }
    esp_err_t result = ESP_OK;
    const cJSON *source;
    cJSON_ArrayForEach(source, sources)
    {
        error[0] = '\0';
        const char *name = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(source, "name"));
        const char *url = source_url(source, script, buffer, error, error_size);
        if (url == NULL && error[0] != '\0') {
            result = ESP_FAIL;
            break;
        }
        const char *body = url == NULL ? NULL : data_cache_get(url);
        if (name == NULL || body == NULL) {
            continue;
        }
        const char *format = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(source, "format"));
        bool is_xml = format != NULL && strcmp(format, "xml") == 0;
        cJSON *value = is_xml ? xml_data_parse(body) : cJSON_Parse(body);
        if (value == NULL) {
            ESP_LOGW(TAG, "Could not read %s from %s", is_xml ? "XML" : "JSON", url);
            continue;
        }
        if (!cJSON_AddItemToObject(data, name, value)) {
            cJSON_Delete(value);
        }
    }
    if (result == ESP_OK) {
        result = script_set_data(script, data, error, error_size);
    }
    cJSON_Delete(data);
    free(buffer);
    return result;
}

static void parse_slot(const cJSON *json, int index, screen_slot_t *slot, int width, int height)
{
    slot->rect.x = clamp_int(cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(json, "x")), 0, width);
    slot->rect.y = clamp_int(cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(json, "y")), 0, height);
    slot->rect.width = clamp_int(cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(json, "width")), 0, width);
    slot->rect.height = clamp_int(cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(json, "height")), 0, height);
    slot->script = NULL;
    slot->error[0] = '\0';
    slot->update_seconds = (int)cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(json, "update"));
    if (slot->update_seconds < MINIMUM_UPDATE_SECONDS) {
        slot->update_seconds = 0;
    }
    parse_string(cJSON_GetObjectItemCaseSensitive(json, "timeZone"), slot->time_zone, sizeof(slot->time_zone));
    utc_offsets_parse(cJSON_GetObjectItemCaseSensitive(json, "utcOffsets"), &slot->utc_offsets);

    // The server tells why a slot has no script, such as a custom widget that was deleted.
    const char *error = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json, "error"));
    if (error != NULL) {
        strlcpy(slot->error, error, sizeof(slot->error));
        return;
    }
    script_t *script = load_slot_script(json, index, slot->error, sizeof(slot->error));
    if (script == NULL) {
        return;
    }
    if (set_slot_data(cJSON_GetObjectItemCaseSensitive(json, "sources"), script, slot->error, sizeof(slot->error)) !=
        ESP_OK) {
        ESP_LOGW(TAG, "Failed to give the data to the script of slot %d: %s", index + 1, slot->error);
        script_free(script);
        return;
    }
    slot->script = script;
}

static canvas_rotation_t parse_rotation(const cJSON *json)
{
    const char *orientation = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json, "orientation"));
    if (orientation == NULL) {
        return CANVAS_ROTATION_0;
    }
    if (strcmp(orientation, "portrait") == 0) {
        return CANVAS_ROTATION_90;
    }
    if (strcmp(orientation, "landscape-inverted") == 0) {
        return CANVAS_ROTATION_180;
    }
    if (strcmp(orientation, "portrait-inverted") == 0) {
        return CANVAS_ROTATION_270;
    }
    return CANVAS_ROTATION_0;
}

static esp_err_t parse_screen(const char *body, screen_t *screen)
{
    cJSON *json = cJSON_Parse(body);
    ESP_RETURN_ON_FALSE(json != NULL, ESP_ERR_INVALID_RESPONSE, TAG, "Screen is not JSON");
    memset(screen, 0, sizeof(*screen));

    const char *kind = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json, "kind"));
    if (kind != NULL && strcmp(kind, "pairing") == 0) {
        const char *code = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json, "pairingCode"));
        screen->is_pairing = true;
        strlcpy(screen->pairing_code, code == NULL ? "" : code, sizeof(screen->pairing_code));
    } else {
        screen->rotation = parse_rotation(json);
        int width = canvas_width(screen->rotation);
        int height = canvas_height(screen->rotation);
        const cJSON *slot;
        cJSON_ArrayForEach(slot, cJSON_GetObjectItemCaseSensitive(json, "slots"))
        {
            if (screen->slot_count == SCREEN_MAX_SLOTS) {
                break;
            }
            parse_slot(slot, screen->slot_count, &screen->slots[screen->slot_count], width, height);
            screen->slot_count++;
        }
        parse_string(cJSON_GetObjectItemCaseSensitive(json, "timeZone"), screen->time_zone,
                     sizeof(screen->time_zone));
        utc_offsets_parse(cJSON_GetObjectItemCaseSensitive(json, "utcOffsets"), &screen->utc_offsets);
    }
    cJSON_Delete(json);
    return ESP_OK;
}

esp_err_t screen_client_fetch(const char *server_url, const char *device_id, const char *device_name, char **body,
                              screen_fetch_result_t *result)
{
    char url[256];
    size_t base_length = strlen(server_url);
    while (base_length > 0 && server_url[base_length - 1] == '/') {
        base_length--;
    }
    snprintf(url, sizeof(url), "%.*s/api/device/%s/screen", (int)base_length, server_url, device_id);

    response_headers_t headers = {0};
    esp_http_client_config_t config = {
        .url = url,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .timeout_ms = 15000,
        .event_handler = handle_event,
        .user_data = &headers,
    };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    ESP_RETURN_ON_FALSE(client != NULL, ESP_FAIL, TAG, "Failed to create the HTTP client");
    esp_http_client_set_header(client, "X-Device-Name", device_name);
    // The server tells from these whether the device runs the latest release.
    char sha256[FIRMWARE_SHA256_SIZE];
    firmware_sha256(sha256);
    esp_http_client_set_header(client, "X-Firmware-Version", firmware_version());
    esp_http_client_set_header(client, "X-Firmware-Sha256", sha256);
    if (last_entity_tag[0] != '\0') {
        esp_http_client_set_header(client, "If-None-Match", last_entity_tag);
    }

    int status = 0;
    esp_err_t error = http_open(client, &status);
    if (error != ESP_OK) {
        ESP_LOGE(TAG, "Failed to connect to %s: %s", url, esp_err_to_name(error));
        esp_http_client_cleanup(client);
        return error;
    }
    result->refresh_after_seconds = clamp_refresh_after(headers.refresh_after_seconds);
    *body = NULL;

    if (status == 304) {
        error = ESP_OK;
    } else if (status == 200) {
        error = http_read_body(client, MAXIMUM_BODY_SIZE, body);
        if (error == ESP_OK) {
            strlcpy(last_entity_tag, headers.entity_tag, sizeof(last_entity_tag));
        }
    } else {
        ESP_LOGE(TAG, "Server returned status %d", status);
        error = ESP_FAIL;
    }
    esp_http_client_cleanup(client);
    return error;
}

void screen_fetch_data(const char *server_url, const char *body)
{
    cJSON *json = cJSON_Parse(body);
    images_begin();
    const cJSON *image;
    cJSON_ArrayForEach(image, cJSON_GetObjectItemCaseSensitive(json, "images"))
    {
        images_use(server_url, image->string,
                   (int)cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(image, "width")),
                   (int)cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(image, "height")),
                   (int64_t)cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(image, "version")));
    }
    images_end();
    char *buffer = malloc(SCRIPT_MAXIMUM_URL_LENGTH + 1);
    char error[SCREEN_ERROR_SIZE];
    data_cache_begin();
    int index = 0;
    const cJSON *slot;
    cJSON_ArrayForEach(slot, cJSON_GetObjectItemCaseSensitive(json, "slots"))
    {
        const cJSON *sources = cJSON_GetObjectItemCaseSensitive(slot, "sources");
        // NOTE: The script runs here only to make the URLs that its functions make from the settings.
        script_t *script =
            buffer != NULL && has_url_function(sources) ? load_slot_script(slot, index, error, sizeof(error)) : NULL;
        const cJSON *source;
        cJSON_ArrayForEach(source, sources)
        {
            error[0] = '\0';
            const char *url = source_url(source, script, buffer, error, sizeof(error));
            int refresh = (int)cJSON_GetNumberValue(cJSON_GetObjectItemCaseSensitive(source, "refresh"));
            if (url != NULL) {
                data_cache_use(url, refresh < MINIMUM_DATA_REFRESH_SECONDS ? MINIMUM_DATA_REFRESH_SECONDS : refresh);
            } else if (error[0] != '\0') {
                ESP_LOGW(TAG, "Failed to make a data URL of slot %d: %s", index + 1, error);
            }
        }
        script_free(script);
        index++;
    }
    data_cache_end();
    free(buffer);
    cJSON_Delete(json);
}

esp_err_t screen_load(const char *body, screen_t *screen)
{
    screen_free(screen);
    esp_err_t error = parse_screen(body, screen);
    if (error != ESP_OK) {
        // Fetches the screen again next time, rather than keeping a screen that did not load.
        screen_client_forget_screen();
    }
    return error;
}

const utc_offsets_t *screen_slot_utc_offsets(const screen_t *screen, const screen_slot_t *slot)
{
    return slot->utc_offsets.count > 0 ? &slot->utc_offsets : &screen->utc_offsets;
}

const char *screen_slot_time_zone(const screen_t *screen, const screen_slot_t *slot)
{
    return slot->utc_offsets.count > 0 ? slot->time_zone : screen->time_zone;
}

time_t screen_next_update(const screen_t *screen, time_t now)
{
    time_t next = 0;
    for (int index = 0; index < screen->slot_count; index++) {
        const screen_slot_t *slot = &screen->slots[index];
        if (slot->update_seconds == 0 || slot->script == NULL) {
            continue;
        }
        int32_t offset = utc_offset_at(screen_slot_utc_offsets(screen, slot), now);
        int64_t local = (int64_t)now + offset;
        int64_t next_local = (local / slot->update_seconds + 1) * slot->update_seconds;
        time_t slot_next = (time_t)(next_local - offset);
        if (next == 0 || slot_next < next) {
            next = slot_next;
        }
    }
    return next;
}

void screen_client_forget_screen(void)
{
    last_entity_tag[0] = '\0';
}

void screen_free(screen_t *screen)
{
    for (int index = 0; index < screen->slot_count; index++) {
        script_free(screen->slots[index].script);
    }
    memset(screen, 0, sizeof(*screen));
}
