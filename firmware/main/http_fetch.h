#pragma once

#include <stddef.h>

#include "esp_err.h"
#include "esp_http_client.h"

// Opens the request and reads the headers of its response, following redirects to another URL, and returns the
// status of the last response.
esp_err_t http_open(esp_http_client_handle_t client, int *status);

// Reads the rest of the response into a new string, which the caller frees. Fails when it is larger than
// `maximum_size` bytes.
esp_err_t http_read_body(esp_http_client_handle_t client, size_t maximum_size, char **body);
