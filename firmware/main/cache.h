#pragma once

#include <stddef.h>

#include "esp_err.h"

// What the device fetched, kept in flash so that it lasts through deep sleep: the screen, the data of the widgets,
// and the images. It is in its own NVS partition, which spreads the writes over its pages.

esp_err_t cache_init(void);

// Reads the value of the key into a new buffer in PSRAM, which the caller frees, with a NUL after it.
esp_err_t cache_read(const char *key, void **value, size_t *length);

esp_err_t cache_write(const char *key, const void *value, size_t length);

// Removes the key, if it is there.
void cache_erase(const char *key);
