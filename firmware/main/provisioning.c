#include "provisioning.h"

#include <stdio.h>
#include <string.h>

#include "cJSON.h"
#include "driver/uart.h"
#include "driver/uart_vfs.h"
#include "esp_check.h"
#include "esp_log.h"
#include "firmware_info.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"

// Little-endian form of 167d00XX-54d0-40a8-a1ec-10888bb2fb57.
#define PROVISIONING_UUID(short_id)                                                                            \
    BLE_UUID128_INIT(0x57, 0xfb, 0xb2, 0x8b, 0x88, 0x10, 0xec, 0xa1, 0xa8, 0x40, 0xd0, 0x54, short_id, 0x00, 0x7d, \
                     0x16)

// The longest line of the serial console, a server URL of the longest in hexadecimal after "setup server ".
#define CONSOLE_LINE_MAX_LENGTH (16 + SETTINGS_SERVER_URL_MAX_LENGTH * 2)
#define CONSOLE_RECEIVE_BUFFER_SIZE 1024
#define CONSOLE_TASK_STACK_SIZE 4096
#define CONSOLE_UART CONFIG_ESP_CONSOLE_UART_NUM

static const char *TAG = "provisioning";

static const ble_uuid128_t service_uuid = PROVISIONING_UUID(0x01);
static const ble_uuid128_t ssid_uuid = PROVISIONING_UUID(0x02);
static const ble_uuid128_t password_uuid = PROVISIONING_UUID(0x03);
static const ble_uuid128_t server_url_uuid = PROVISIONING_UUID(0x04);
static const ble_uuid128_t command_uuid = PROVISIONING_UUID(0x05);
static const ble_uuid128_t status_uuid = PROVISIONING_UUID(0x06);

static settings_t pending_settings;
static QueueHandle_t request_queue;
static char current_device_id[16];
static char current_device_name[24];
static provisioning_state_t current_state = PROVISIONING_STATE_WAITING;
static char current_ip_address[16];
static uint16_t status_value_handle;
static uint8_t own_address_type;

static void start_advertising(void);

static int write_string(struct os_mbuf *buffer, char *value, size_t size)
{
    uint16_t length = OS_MBUF_PKTLEN(buffer);
    if (length >= size) {
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    uint16_t copied_length = 0;
    if (ble_hs_mbuf_to_flat(buffer, value, size - 1, &copied_length) != 0) {
        return BLE_ATT_ERR_UNLIKELY;
    }
    value[copied_length] = '\0';
    return 0;
}

static const char *state_name(provisioning_state_t state)
{
    switch (state) {
    case PROVISIONING_STATE_WAITING:
        return "waiting";
    case PROVISIONING_STATE_CONNECTING:
        return "connecting";
    case PROVISIONING_STATE_CONNECTED:
        return "connected";
    case PROVISIONING_STATE_FAILED:
        return "failed";
    }
    return "unknown";
}

static int append_status(struct os_mbuf *buffer)
{
    char status[96];
    int length = snprintf(status, sizeof(status), "{\"state\":\"%s\",\"ip\":\"%s\",\"deviceId\":\"%s\"}",
                          state_name(current_state), current_ip_address, current_device_id);
    return os_mbuf_append(buffer, status, length) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
}

static int access_characteristic(uint16_t connection_handle, uint16_t attribute_handle,
                                 struct ble_gatt_access_ctxt *context, void *argument)
{
    const ble_uuid_t *uuid = context->chr->uuid;
    bool is_read = context->op == BLE_GATT_ACCESS_OP_READ_CHR;

    if (ble_uuid_cmp(uuid, &ssid_uuid.u) == 0) {
        if (is_read) {
            return os_mbuf_append(context->om, pending_settings.ssid, strlen(pending_settings.ssid));
        }
        return write_string(context->om, pending_settings.ssid, sizeof(pending_settings.ssid));
    }
    if (ble_uuid_cmp(uuid, &password_uuid.u) == 0) {
        return write_string(context->om, pending_settings.password, sizeof(pending_settings.password));
    }
    if (ble_uuid_cmp(uuid, &server_url_uuid.u) == 0) {
        if (is_read) {
            return os_mbuf_append(context->om, pending_settings.server_url, strlen(pending_settings.server_url));
        }
        return write_string(context->om, pending_settings.server_url, sizeof(pending_settings.server_url));
    }
    if (ble_uuid_cmp(uuid, &command_uuid.u) == 0) {
        char command[16];
        int result = write_string(context->om, command, sizeof(command));
        if (result != 0) {
            return result;
        }
        if (strcmp(command, "apply") != 0) {
            return BLE_ATT_ERR_VALUE_NOT_ALLOWED;
        }
        xQueueOverwrite(request_queue, &pending_settings);
        return 0;
    }
    if (ble_uuid_cmp(uuid, &status_uuid.u) == 0) {
        return append_status(context->om);
    }
    return BLE_ATT_ERR_UNLIKELY;
}

static const struct ble_gatt_svc_def services[] = {
    {
        .type = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid = &service_uuid.u,
        .characteristics =
            (struct ble_gatt_chr_def[]){
                {.uuid = &ssid_uuid.u,
                 .access_cb = access_characteristic,
                 .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_WRITE},
                {.uuid = &password_uuid.u, .access_cb = access_characteristic, .flags = BLE_GATT_CHR_F_WRITE},
                {.uuid = &server_url_uuid.u,
                 .access_cb = access_characteristic,
                 .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_WRITE},
                {.uuid = &command_uuid.u, .access_cb = access_characteristic, .flags = BLE_GATT_CHR_F_WRITE},
                {.uuid = &status_uuid.u,
                 .access_cb = access_characteristic,
                 .val_handle = &status_value_handle,
                 .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY},
                {0},
            },
    },
    {0},
};

static int handle_gap_event(struct ble_gap_event *event, void *argument)
{
    switch (event->type) {
    case BLE_GAP_EVENT_CONNECT:
        if (event->connect.status == 0) {
            ESP_LOGI(TAG, "Client connected");
        } else {
            start_advertising();
        }
        break;
    case BLE_GAP_EVENT_DISCONNECT:
        ESP_LOGI(TAG, "Client disconnected (reason %d)", event->disconnect.reason);
        start_advertising();
        break;
    case BLE_GAP_EVENT_ADV_COMPLETE:
        start_advertising();
        break;
    default:
        break;
    }
    return 0;
}

static void start_advertising(void)
{
    struct ble_hs_adv_fields fields = {0};
    fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
    fields.uuids128 = &service_uuid;
    fields.num_uuids128 = 1;
    fields.uuids128_is_complete = 1;
    int result = ble_gap_adv_set_fields(&fields);
    if (result != 0) {
        ESP_LOGE(TAG, "Failed to set advertising fields: %d", result);
        return;
    }

    // NOTE: The name goes into the scan response because the 128-bit UUID fills most of the 31-byte packet.
    const char *name = ble_svc_gap_device_name();
    struct ble_hs_adv_fields response_fields = {0};
    response_fields.name = (const uint8_t *)name;
    response_fields.name_len = strlen(name);
    response_fields.name_is_complete = 1;
    result = ble_gap_adv_rsp_set_fields(&response_fields);
    if (result != 0) {
        ESP_LOGE(TAG, "Failed to set scan response fields: %d", result);
        return;
    }

    struct ble_gap_adv_params parameters = {
        .conn_mode = BLE_GAP_CONN_MODE_UND,
        .disc_mode = BLE_GAP_DISC_MODE_GEN,
    };
    result = ble_gap_adv_start(own_address_type, NULL, BLE_HS_FOREVER, &parameters, handle_gap_event, NULL);
    if (result != 0 && result != BLE_HS_EALREADY) {
        ESP_LOGE(TAG, "Failed to start advertising: %d", result);
    }
}

static void handle_sync(void)
{
    ble_hs_util_ensure_addr(0);
    ble_hs_id_infer_auto(0, &own_address_type);
    start_advertising();
}

static void handle_reset(int reason)
{
    ESP_LOGW(TAG, "BLE host reset: %d", reason);
}

static void run_host(void *argument)
{
    nimble_port_run();
    nimble_port_freertos_deinit();
}

static void answer(const char *text)
{
    printf("setup: %s\n", text);
    fflush(stdout);
}

static int hex_digit(char character)
{
    if (character >= '0' && character <= '9') {
        return character - '0';
    }
    if (character >= 'a' && character <= 'f') {
        return character - 'a' + 10;
    }
    if (character >= 'A' && character <= 'F') {
        return character - 'A' + 10;
    }
    return -1;
}

// Writes the value in hexadecimal to the setting, or leaves it when the value is not hexadecimal or too long.
static bool write_hex(const char *hex, char *value, size_t size)
{
    size_t length = strlen(hex);
    if (length % 2 != 0 || length / 2 >= size) {
        return false;
    }
    char decoded[SETTINGS_SERVER_URL_MAX_LENGTH + 1];
    for (size_t index = 0; index < length / 2; index++) {
        int high = hex_digit(hex[index * 2]);
        int low = hex_digit(hex[index * 2 + 1]);
        if (high < 0 || low < 0 || (high == 0 && low == 0)) {
            return false;
        }
        decoded[index] = (char)(high << 4 | low);
    }
    decoded[length / 2] = '\0';
    strlcpy(value, decoded, size);
    return true;
}

static void answer_status(void)
{
    cJSON *status = cJSON_CreateObject();
    cJSON_AddStringToObject(status, "state", state_name(current_state));
    cJSON_AddStringToObject(status, "ip", current_ip_address);
    cJSON_AddStringToObject(status, "deviceId", current_device_id);
    cJSON_AddStringToObject(status, "name", current_device_name);
    cJSON_AddStringToObject(status, "ssid", pending_settings.ssid);
    cJSON_AddStringToObject(status, "serverUrl", pending_settings.server_url);
    cJSON_AddStringToObject(status, "version", firmware_version());
    char app_sha256[FIRMWARE_SHA256_SIZE];
    firmware_sha256(app_sha256);
    cJSON_AddStringToObject(status, "appSha256", app_sha256);
    char *json = cJSON_PrintUnformatted(status);
    cJSON_Delete(status);
    if (json == NULL) {
        answer("error out of memory");
        return;
    }
    printf("setup: status %s\n", json);
    fflush(stdout);
    cJSON_free(json);
}

static void handle_console_line(char *line)
{
    static const char prefix[] = "setup ";
    if (strncmp(line, prefix, sizeof(prefix) - 1) != 0) {
        return;
    }
    char *command = line + sizeof(prefix) - 1;
    char *argument = strchr(command, ' ');
    if (argument != NULL) {
        *argument++ = '\0';
    } else {
        argument = "";
    }

    if (strcmp(command, "status") == 0) {
        answer_status();
    } else if (strcmp(command, "ssid") == 0) {
        answer(write_hex(argument, pending_settings.ssid, sizeof(pending_settings.ssid)) ? "ok" : "error invalid ssid");
    } else if (strcmp(command, "password") == 0) {
        answer(write_hex(argument, pending_settings.password, sizeof(pending_settings.password))
                   ? "ok"
                   : "error invalid password");
    } else if (strcmp(command, "server") == 0) {
        answer(write_hex(argument, pending_settings.server_url, sizeof(pending_settings.server_url))
                   ? "ok"
                   : "error invalid server");
    } else if (strcmp(command, "apply") == 0) {
        xQueueOverwrite(request_queue, &pending_settings);
        answer("ok");
    } else {
        answer("error unknown command");
    }
}

static void run_console(void *argument)
{
    char line[CONSOLE_LINE_MAX_LENGTH + 1];
    size_t length = 0;
    bool is_overlong = false;
    while (true) {
        uint8_t byte;
        if (uart_read_bytes(CONSOLE_UART, &byte, 1, portMAX_DELAY) != 1) {
            continue;
        }
        if (byte == '\n' || byte == '\r') {
            if (is_overlong) {
                answer("error line too long");
            } else if (length > 0) {
                line[length] = '\0';
                handle_console_line(line);
            }
            length = 0;
            is_overlong = false;
        } else if (length < CONSOLE_LINE_MAX_LENGTH) {
            line[length++] = (char)byte;
        } else {
            is_overlong = true;
        }
    }
}

// NOTE: The console's UART has no driver until now, which the log writes to directly. The driver reads the lines,
// and the log goes through it too, so that the answers and the log do not write over each other.
static esp_err_t start_console(void)
{
    ESP_RETURN_ON_ERROR(uart_driver_install(CONSOLE_UART, CONSOLE_RECEIVE_BUFFER_SIZE, 0, 0, NULL, 0), TAG,
                        "Failed to install the console's UART driver");
    uart_vfs_dev_use_driver(CONSOLE_UART);
    ESP_RETURN_ON_FALSE(xTaskCreate(run_console, "setup_console", CONSOLE_TASK_STACK_SIZE, NULL, 5, NULL) == pdPASS,
                        ESP_ERR_NO_MEM, TAG, "Failed to start the console");
    return ESP_OK;
}

esp_err_t provisioning_start(const char *device_name, const char *device_id, const settings_t *initial_settings)
{
    strlcpy(current_device_id, device_id, sizeof(current_device_id));
    strlcpy(current_device_name, device_name, sizeof(current_device_name));
    pending_settings = *initial_settings;

    request_queue = xQueueCreate(1, sizeof(settings_t));
    ESP_RETURN_ON_FALSE(request_queue != NULL, ESP_ERR_NO_MEM, TAG, "Failed to create the queue");

    ESP_RETURN_ON_ERROR(nimble_port_init(), TAG, "Failed to initialize NimBLE");
    ble_hs_cfg.sync_cb = handle_sync;
    ble_hs_cfg.reset_cb = handle_reset;

    ble_svc_gap_init();
    ble_svc_gatt_init();
    ESP_RETURN_ON_FALSE(ble_gatts_count_cfg(services) == 0, ESP_FAIL, TAG, "Failed to count services");
    ESP_RETURN_ON_FALSE(ble_gatts_add_svcs(services) == 0, ESP_FAIL, TAG, "Failed to add services");
    ESP_RETURN_ON_FALSE(ble_svc_gap_device_name_set(device_name) == 0, ESP_FAIL, TAG, "Failed to set the name");

    nimble_port_freertos_init(run_host);
    ESP_LOGI(TAG, "Advertising as %s", device_name);
    return start_console();
}

bool provisioning_wait_request(settings_t *request, uint32_t timeout_ms)
{
    return xQueueReceive(request_queue, request, pdMS_TO_TICKS(timeout_ms)) == pdTRUE;
}

void provisioning_set_state(provisioning_state_t state, const char *ip_address)
{
    current_state = state;
    strlcpy(current_ip_address, ip_address != NULL ? ip_address : "", sizeof(current_ip_address));
    ble_gatts_chr_updated(status_value_handle);
}
