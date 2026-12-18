#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

// Starts Wi-Fi, the first time, and blocks until an IP address is assigned, the retries are exhausted, or the timeout expires.
// After a successful connection the station reconnects automatically when the link drops.
esp_err_t network_connect(const char *ssid, const char *password, uint32_t timeout_ms);

bool network_is_connected(void);

// Turns Wi-Fi off until the next network_connect, which starts it again.
void network_stop(void);

// Writes an empty string when there is no IP address.
void network_get_ip_address(char *buffer, size_t size);

// Each connection sets the clock to UTC with SNTP. The local time is left to the screen's UTC offsets.
bool network_wait_until_time_synced(int timeout_ms);
bool network_is_time_valid(void);
