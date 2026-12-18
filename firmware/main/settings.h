#pragma once

#include <stdbool.h>

#include "esp_err.h"

#define SETTINGS_SSID_MAX_LENGTH 32
#define SETTINGS_PASSWORD_MAX_LENGTH 64
#define SETTINGS_SERVER_URL_MAX_LENGTH 128

typedef struct {
    char ssid[SETTINGS_SSID_MAX_LENGTH + 1];
    char password[SETTINGS_PASSWORD_MAX_LENGTH + 1];
    // Base URL of the server, such as "https://example.workers.dev".
    char server_url[SETTINGS_SERVER_URL_MAX_LENGTH + 1];
} settings_t;

esp_err_t settings_init(void);

// Missing keys are returned as empty strings.
esp_err_t settings_load(settings_t *settings);
esp_err_t settings_save(const settings_t *settings);

bool settings_has_wifi(const settings_t *settings);
bool settings_has_server(const settings_t *settings);
