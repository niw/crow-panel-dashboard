#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"
#include "settings.h"

// The setup takes the Wi-Fi network and the server URL in two ways, which share the values written so far.
//
// The GATT service, which the web app's Add device and tools/device.py use over Bluetooth:
// Service:    167d0001-54d0-40a8-a1ec-10888bb2fb57
// SSID:       167d0002-... (read, write)
// Password:   167d0003-... (write) The saved password is kept until a new one is written.
// Server URL: 167d0004-... (read, write)
// Command:    167d0005-... (write) "apply" requests a connection with the written values.
// Status:     167d0006-... (read, notify) JSON with state, ip, and deviceId.
//
// The serial console on the console's UART, which the web app's Add device and tools/device.py use over USB. Each
// command is a line, and each answer is a line that starts with "setup: ", between the lines of the log. Values are
// in hexadecimal UTF-8, so that they can hold any character.
// setup status           Answers "status" and JSON with state, ip, deviceId, name, ssid, serverUrl, and the firmware's
//                        version and appSha256, the SHA-256 of its ELF, which names its build.
// setup ssid <hex>       Answers "ok". As the characteristics, until "apply".
// setup password [<hex>]
// setup server <hex>
// setup apply            Answers "ok", and requests a connection with the written values.
// A command that fails answers "error" and why.

typedef enum {
    PROVISIONING_STATE_WAITING,
    PROVISIONING_STATE_CONNECTING,
    PROVISIONING_STATE_CONNECTED,
    PROVISIONING_STATE_FAILED,
} provisioning_state_t;

esp_err_t provisioning_start(const char *device_name, const char *device_id, const settings_t *initial_settings);

// Returns true when a client writes "apply" to the command characteristic.
bool provisioning_wait_request(settings_t *request, uint32_t timeout_ms);

void provisioning_set_state(provisioning_state_t state, const char *ip_address);
