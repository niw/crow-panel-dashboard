#include "http_fetch.h"

#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

#include "esp_check.h"
#include "esp_heap_caps.h"
#include "esp_log.h"

#define BODY_CHUNK_SIZE (16 * 1024)
#define MAXIMUM_REDIRECTS 5

static const char *TAG = "http_fetch";

static bool is_redirect(int status)
{
    return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
}

esp_err_t http_open(esp_http_client_handle_t client, int *status)
{
    for (int redirects = 0;; redirects++) {
        esp_err_t error = esp_http_client_open(client, 0);
        if (error != ESP_OK) {
            return error;
        }
        esp_http_client_fetch_headers(client);
        *status = esp_http_client_get_status_code(client);
        if (!is_redirect(*status) || redirects == MAXIMUM_REDIRECTS) {
            return ESP_OK;
        }
        // NOTE: The rest of the response is read first, so that the connection can serve the next request.
        esp_http_client_flush_response(client, NULL);
        error = esp_http_client_set_redirection(client);
        if (error != ESP_OK) {
            ESP_LOGW(TAG, "Status %d without a location to follow", *status);
            return ESP_OK;
        }
        esp_http_client_close(client);
    }
}

// NOTE: The buffer is in PSRAM, and grows as the body comes.
esp_err_t http_read_body(esp_http_client_handle_t client, size_t maximum_size, char **body)
{
    size_t capacity = BODY_CHUNK_SIZE < maximum_size ? BODY_CHUNK_SIZE : maximum_size;
    size_t length = 0;
    char *buffer = heap_caps_malloc(capacity + 1, MALLOC_CAP_SPIRAM);
    ESP_RETURN_ON_FALSE(buffer != NULL, ESP_ERR_NO_MEM, TAG, "Out of memory");
    while (true) {
        if (length == capacity) {
            // A body of exactly the maximum size reads nothing more.
            if (capacity >= maximum_size) {
                char extra;
                if (esp_http_client_read(client, &extra, 1) <= 0) {
                    break;
                }
                free(buffer);
                ESP_LOGE(TAG, "Body is larger than %u bytes", (unsigned)maximum_size);
                return ESP_ERR_INVALID_SIZE;
            }
            capacity = capacity + BODY_CHUNK_SIZE < maximum_size ? capacity + BODY_CHUNK_SIZE : maximum_size;
            char *grown = heap_caps_realloc(buffer, capacity + 1, MALLOC_CAP_SPIRAM);
            if (grown == NULL) {
                free(buffer);
                ESP_LOGE(TAG, "Out of memory for a body of %u bytes", (unsigned)capacity);
                return ESP_ERR_NO_MEM;
            }
            buffer = grown;
        }
        int read = esp_http_client_read(client, buffer + length, capacity - length);
        if (read <= 0) {
            break;
        }
        if (memchr(buffer + length, '\0', read) != NULL) {
            free(buffer);
            ESP_LOGE(TAG, "Unexpected NUL in response body");
            return ESP_ERR_INVALID_RESPONSE;
        }
        length += read;
    }
    buffer[length] = '\0';
    *body = buffer;
    return ESP_OK;
}
