#include "epd.h"

#include <string.h>

#include "driver/gpio.h"
#include "driver/spi_master.h"
#include "esp_attr.h"
#include "esp_check.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_pm.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "sdkconfig.h"

// NOTE: The 5.79-inch panel is driven by two cascaded SSD1683 controllers.
// Each controller drives 396 of the 792 columns, but its RAM is 400 columns wide,
// so the panel RAM is 800 columns wide with 8 unused columns at the seam.
// The primary controller is addressed with the regular commands (0x24, 0x44, ...),
// and the secondary one with the same commands offset by 0x80 (0xA4, 0xC4, ...).
// The secondary controller takes its clock and voltages from the primary one, which has to be told that it is cascaded.
//
// A partial refresh compares the BW RAM (0x24), the new image, with the RED RAM (0x26), the old one, and drives only
// the pixels that differ. The RED RAM keeps the image that the panel shows after each refresh, through the panel's
// deep sleep mode 1, as GxEPD2's driver of this panel (GxEPD2_579_GDEY0579T93) does.

#define PIN_POWER GPIO_NUM_7
#define PIN_SCK GPIO_NUM_12
#define PIN_MOSI GPIO_NUM_11
#define PIN_CS GPIO_NUM_45
#define PIN_DC GPIO_NUM_46
#define PIN_RESET GPIO_NUM_47
#define PIN_BUSY GPIO_NUM_48

#define PANEL_RAM_WIDTH 800
#define PANEL_RAM_BYTES_PER_ROW (PANEL_RAM_WIDTH / 8)
#define PANEL_HEIGHT 272
#define PANEL_SEAM_COLUMN 396
#define PANEL_SEAM_GAP 8
#define CONTROLLER_BYTES_PER_ROW (PANEL_RAM_BYTES_PER_ROW / 2)
#define CONTROLLER_RAM_SIZE (CONTROLLER_BYTES_PER_ROW * PANEL_HEIGHT)
#define SPI_CHUNK_SIZE 4096
#define SPI_CLOCK_HZ (20 * 1000 * 1000)
// The cycles of SCL that CS# goes low before a transfer and stays low after it.
#define SPI_CS_MARGIN_CYCLES 2
// Temperature in degrees Celsius used to select the LUT for the fast refresh.
#define FAST_REFRESH_TEMPERATURE 100
#define BUSY_TIMEOUT_MS 15000

static const char *TAG = "epd";

static spi_device_handle_t spi_device;
static uint8_t *panel_ram;
static uint8_t *transfer_buffer;
static SemaphoreHandle_t idle_semaphore;
static esp_pm_lock_handle_t no_sleep_lock;
static esp_pm_lock_handle_t maximum_frequency_lock;
static int partial_again_count = CONFIG_DASHBOARD_PARTIAL_REFRESH_AGAIN;
static epd_again_scope_t partial_again_scope = EPD_AGAIN_ALL_PIXELS;
static bool is_initialized;

static void write_command(uint8_t command)
{
    gpio_set_level(PIN_DC, 0);
    spi_transaction_t transaction = {
        .length = 8,
        .flags = SPI_TRANS_USE_TXDATA,
        .tx_data = {command},
    };
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi_device, &transaction));
}

static void write_data(const uint8_t *data, size_t length)
{
    gpio_set_level(PIN_DC, 1);
    while (length > 0) {
        size_t chunk = length > SPI_CHUNK_SIZE ? SPI_CHUNK_SIZE : length;
        spi_transaction_t transaction = {
            .length = chunk * 8,
        };
        if (chunk <= 4) {
            transaction.flags = SPI_TRANS_USE_TXDATA;
            memcpy(transaction.tx_data, data, chunk);
        } else {
            transaction.tx_buffer = data;
        }
        ESP_ERROR_CHECK(spi_device_polling_transmit(spi_device, &transaction));
        data += chunk;
        length -= chunk;
    }
}

static void write_command_with_data(uint8_t command, const uint8_t *data, size_t length)
{
    write_command(command);
    write_data(data, length);
}

#define WRITE(command, ...)                                                           \
    do {                                                                              \
        static const uint8_t data_[] = {__VA_ARGS__};                                 \
        write_command_with_data((command), data_, sizeof(data_));                    \
    } while (0)

static void IRAM_ATTR handle_busy_interrupt(void *argument)
{
    BaseType_t is_woken = pdFALSE;
    xSemaphoreGiveFromISR(idle_semaphore, &is_woken);
    if (is_woken) {
        portYIELD_FROM_ISR();
    }
}

// NOTE: The end of BUSY is taken by its interrupt, which is sooner than polling at the tick of 10 ms. epd_show holds
// the lock that keeps the chip out of light sleep, which would delay the interrupt.
static void wait_until_idle(void)
{
    xSemaphoreTake(idle_semaphore, 0);
    gpio_intr_enable(PIN_BUSY);
    // BUSY may have fallen before the interrupt was enabled.
    if (gpio_get_level(PIN_BUSY) == 1 && xSemaphoreTake(idle_semaphore, pdMS_TO_TICKS(BUSY_TIMEOUT_MS)) != pdTRUE) {
        ESP_LOGW(TAG, "Timed out waiting for the panel");
    }
    gpio_intr_disable(PIN_BUSY);
}

static void hardware_reset(void)
{
    vTaskDelay(pdMS_TO_TICKS(10));
    gpio_set_level(PIN_RESET, 0);
    vTaskDelay(pdMS_TO_TICKS(10));
    gpio_set_level(PIN_RESET, 1);
    vTaskDelay(pdMS_TO_TICKS(10));
    wait_until_idle();
}

static void set_primary_window(void)
{
    // Data entry mode: Y decrements, X increments, and the address counter moves along Y first.
    WRITE(0x11, 0x05);
    WRITE(0x44, 0x00, CONTROLLER_BYTES_PER_ROW - 1);
    WRITE(0x45, (PANEL_HEIGHT - 1) & 0xFF, (PANEL_HEIGHT - 1) >> 8, 0x00, 0x00);
}

static void set_primary_cursor(void)
{
    WRITE(0x4E, 0x00);
    WRITE(0x4F, (PANEL_HEIGHT - 1) & 0xFF, (PANEL_HEIGHT - 1) >> 8);
}

static void set_secondary_window(void)
{
    // The secondary controller is mounted mirrored, so X decrements.
    WRITE(0x91, 0x04);
    WRITE(0xC4, CONTROLLER_BYTES_PER_ROW - 1, 0x00);
    WRITE(0xC5, (PANEL_HEIGHT - 1) & 0xFF, (PANEL_HEIGHT - 1) >> 8, 0x00, 0x00);
}

static void set_secondary_cursor(void)
{
    WRITE(0xCE, CONTROLLER_BYTES_PER_ROW - 1);
    WRITE(0xCF, (PANEL_HEIGHT - 1) & 0xFF, (PANEL_HEIGHT - 1) >> 8);
}

static uint8_t reverse_bits(uint8_t value)
{
    value = (uint8_t)((value & 0xF0) >> 4 | (value & 0x0F) << 4);
    value = (uint8_t)((value & 0xCC) >> 2 | (value & 0x33) << 2);
    value = (uint8_t)((value & 0xAA) >> 1 | (value & 0x55) << 1);
    return value;
}

#define SEAM_CANVAS_BYTE (PANEL_SEAM_COLUMN / 8)
#define LEFT_LAST_RAM_BYTE ((PANEL_RAM_WIDTH - 1) / 8)
#define RIGHT_LAST_RAM_BYTE ((PANEL_RAM_WIDTH - 1 - PANEL_SEAM_GAP) / 8)

_Static_assert(CANVAS_HEIGHT == PANEL_HEIGHT, "The canvas and the panel have the same rows");
_Static_assert(PANEL_SEAM_COLUMN % 8 == 4, "The seam falls in the middle of a canvas byte");

static void convert_canvas(const canvas_t *canvas)
{
    // NOTE: The panel is mounted upside down relative to the canvas, so both axes are flipped. Canvas column x is
    // RAM column 799 - x left of the seam and 791 - x right of it, so each canvas byte is a RAM byte with its bits
    // reversed. The seam falls in the middle of a canvas byte, whose halves go to the two RAM bytes next to the seam
    // gap, which stays white.
    for (int y = 0; y < CANVAS_HEIGHT; y++) {
        const uint8_t *source = canvas->buffer + y * CANVAS_BYTES_PER_ROW;
        uint8_t *row = panel_ram + (PANEL_HEIGHT - 1 - y) * PANEL_RAM_BYTES_PER_ROW;
        for (int column = 0; column < CANVAS_BYTES_PER_ROW; column++) {
            uint8_t reversed = reverse_bits(source[column]);
            if (column < SEAM_CANVAS_BYTE) {
                row[LEFT_LAST_RAM_BYTE - column] = reversed;
            } else if (column > SEAM_CANVAS_BYTE) {
                row[RIGHT_LAST_RAM_BYTE - column] = reversed;
            } else {
                row[LEFT_LAST_RAM_BYTE - column] = 0xF0 | (reversed & 0x0F);
                row[RIGHT_LAST_RAM_BYTE - column] = (reversed & 0xF0) | 0x0F;
            }
        }
    }
}

static void fill_transfer_buffer(const uint8_t *source, int first_column_byte)
{
    // The address counter moves along Y first, so each byte column is sent top to bottom.
    size_t index = 0;
    for (int column = first_column_byte; column < first_column_byte + CONTROLLER_BYTES_PER_ROW; column++) {
        for (int row = 0; row < PANEL_HEIGHT; row++) {
            transfer_buffer[index++] = source[row * PANEL_RAM_BYTES_PER_ROW + column];
        }
    }
}

static void write_ram(const uint8_t *source, uint8_t primary_command, uint8_t secondary_command)
{
    fill_transfer_buffer(source, 0);
    set_primary_cursor();
    write_command_with_data(primary_command, transfer_buffer, CONTROLLER_RAM_SIZE);

    fill_transfer_buffer(source, CONTROLLER_BYTES_PER_ROW);
    set_secondary_cursor();
    write_command_with_data(secondary_command, transfer_buffer, CONTROLLER_RAM_SIZE);
}

#define MAXIMUM_STAGES 12

// The time of each stage of a refresh, which epd_show logs.
static struct {
    const char *names[MAXIMUM_STAGES];
    int64_t microseconds[MAXIMUM_STAGES];
    int count;
    int64_t last_time;
} stages;

static void start_stages(void)
{
    stages.count = 0;
    stages.last_time = esp_timer_get_time();
}

// Records the time since the last stage ended as the stage of the name.
static void end_stage(const char *name)
{
    int64_t now = esp_timer_get_time();
    if (stages.count < MAXIMUM_STAGES) {
        stages.names[stages.count] = name;
        stages.microseconds[stages.count] = now - stages.last_time;
        stages.count++;
    }
    stages.last_time = now;
}

static void log_stages(void)
{
    char text[MAXIMUM_STAGES * 24];
    size_t length = 0;
    int64_t total = 0;
    for (int index = 0; index < stages.count && length < sizeof(text); index++) {
        length += snprintf(text + length, sizeof(text) - length, "%s%s %lld", index == 0 ? "" : ", ",
                           stages.names[index], stages.microseconds[index] / 1000);
        total += stages.microseconds[index];
    }
    ESP_LOGI(TAG, "Refreshed in %lld ms: %s", total / 1000, text);
}

static void activate(uint8_t control)
{
    write_command_with_data(0x22, &control, 1);
    write_command(0x20);
    wait_until_idle();
}

static void write_old_image(void)
{
    write_ram(panel_ram, 0x26, 0xA6);
    end_stage("RED RAM");
}

// Drives the pixels that differ between the BW RAM, the new image, and the RED RAM, the old one, with the black/white
// waveform, drives the pixels again as the scope tells the given number of times, and writes the new image to the RED
// RAM as the old one of the next partial refresh.
// NOTE: The RAM ping-pong of display mode 2 is disabled after the software reset, so the RED RAM keeps what is written
// to it through the drives. To drive every pixel again, the new image is written to it and it is read inverted, which
// tells that every pixel changed, so every pixel is driven toward the color that it has. To drive the pixels that
// changed again, it keeps the old image, so each drive repeats the change from the old image to the new one. The
// temperature and the LUT are loaded once, and the analog power stays on between the drives.
static void refresh_partially(int again_count, epd_again_scope_t scope)
{
    // The border follows VCOM, and the controllers are cascaded.
    WRITE(0x3C, 0x80);
    WRITE(0x21, 0x00, 0x10);
    // Turn on the clock and the analog power, load the temperature and the LUT, and drive the display in mode 2.
    activate(0xFC);
    end_stage("drive");
    bool is_old_image_written = false;
    if (again_count > 0 && scope == EPD_AGAIN_ALL_PIXELS) {
        write_old_image();
        is_old_image_written = true;
        WRITE(0x21, 0x80, 0x10);
    }
    for (int time = 0; time < again_count; time++) {
        // Drive the display in mode 2 with the loaded LUT.
        activate(0x0C);
        end_stage("again");
    }
    // Turn off the analog power and the clock.
    activate(0x03);
    end_stage("power off");
    if (!is_old_image_written) {
        write_old_image();
    }
}

static const gpio_num_t kept_pins[] = {PIN_POWER, PIN_SCK, PIN_MOSI, PIN_CS, PIN_DC, PIN_RESET, PIN_BUSY};

esp_err_t epd_init(void)
{
    if (is_initialized) {
        return ESP_OK;
    }
    panel_ram = heap_caps_malloc(PANEL_RAM_BYTES_PER_ROW * PANEL_HEIGHT, MALLOC_CAP_INTERNAL);
    transfer_buffer = heap_caps_malloc(CONTROLLER_RAM_SIZE, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    ESP_RETURN_ON_FALSE(panel_ram != NULL && transfer_buffer != NULL, ESP_ERR_NO_MEM, TAG, "Out of memory");

    gpio_config_t output_config = {
        .pin_bit_mask = BIT64(PIN_POWER) | BIT64(PIN_DC) | BIT64(PIN_RESET),
        .mode = GPIO_MODE_OUTPUT,
    };
    ESP_RETURN_ON_ERROR(gpio_config(&output_config), TAG, "Failed to configure output pins");
    gpio_config_t input_config = {
        .pin_bit_mask = BIT64(PIN_BUSY),
        .mode = GPIO_MODE_INPUT,
        .intr_type = GPIO_INTR_NEGEDGE,
    };
    ESP_RETURN_ON_ERROR(gpio_config(&input_config), TAG, "Failed to configure the busy pin");
    ESP_RETURN_ON_ERROR(gpio_intr_disable(PIN_BUSY), TAG, "Failed to disable the busy interrupt");
    idle_semaphore = xSemaphoreCreateBinary();
    ESP_RETURN_ON_FALSE(idle_semaphore != NULL, ESP_ERR_NO_MEM, TAG, "Out of memory");
    esp_err_t error = gpio_install_isr_service(0);
    ESP_RETURN_ON_FALSE(error == ESP_OK || error == ESP_ERR_INVALID_STATE, error, TAG,
                        "Failed to install the interrupt service");
    ESP_RETURN_ON_ERROR(gpio_isr_handler_add(PIN_BUSY, handle_busy_interrupt, NULL), TAG,
                        "Failed to add the busy interrupt handler");
    ESP_RETURN_ON_ERROR(esp_pm_lock_create(ESP_PM_NO_LIGHT_SLEEP, 0, "epd", &no_sleep_lock), TAG,
                        "Failed to create the sleep lock");
    ESP_RETURN_ON_ERROR(esp_pm_lock_create(ESP_PM_CPU_FREQ_MAX, 0, "epd", &maximum_frequency_lock), TAG,
                        "Failed to create the frequency lock");

    // NOTE: The pins keep their state in light sleep, so that the panel stays powered and idle. The pins that
    // epd_hold_for_deep_sleep holds are released first.
    for (int index = 0; index < sizeof(kept_pins) / sizeof(kept_pins[0]); index++) {
        gpio_hold_dis(kept_pins[index]);
        gpio_sleep_sel_dis(kept_pins[index]);
    }
    gpio_set_level(PIN_POWER, 1);
    gpio_set_level(PIN_RESET, 1);
    vTaskDelay(pdMS_TO_TICKS(20));

    spi_bus_config_t bus_config = {
        .sclk_io_num = PIN_SCK,
        .mosi_io_num = PIN_MOSI,
        .miso_io_num = -1,
        .quadwp_io_num = -1,
        .quadhd_io_num = -1,
        .max_transfer_sz = SPI_CHUNK_SIZE,
    };
    ESP_RETURN_ON_ERROR(spi_bus_initialize(SPI2_HOST, &bus_config, SPI_DMA_CH_AUTO), TAG, "Failed to initialize the SPI bus");

    // NOTE: The SSD1683 takes writes at up to 20 MHz, and needs CS# low for 60 ns before the first edge of SCL and
    // after the last one, which are longer than half a clock at that rate. The panel is only written to, so the
    // device is half duplex, which lets CS# go low early.
    spi_device_interface_config_t device_config = {
        .clock_speed_hz = SPI_CLOCK_HZ,
        .mode = 0,
        .spics_io_num = PIN_CS,
        .cs_ena_pretrans = SPI_CS_MARGIN_CYCLES,
        .cs_ena_posttrans = SPI_CS_MARGIN_CYCLES,
        .flags = SPI_DEVICE_HALFDUPLEX,
        .queue_size = 1,
    };
    ESP_RETURN_ON_ERROR(spi_bus_add_device(SPI2_HOST, &device_config, &spi_device), TAG, "Failed to add the SPI device");

    is_initialized = true;
    return ESP_OK;
}

void epd_set_partial_again_count(int count)
{
    partial_again_count = count;
}

int epd_partial_again_count(void)
{
    return partial_again_count;
}

void epd_set_partial_again_scope(epd_again_scope_t scope)
{
    partial_again_scope = scope;
}

epd_again_scope_t epd_partial_again_scope(void)
{
    return partial_again_scope;
}

esp_err_t epd_show(const canvas_t *canvas, epd_refresh_mode_t mode)
{
    // NOTE: Light sleep and the lowest CPU frequency, which the chip uses otherwise, would slow the refresh down.
    esp_pm_lock_acquire(no_sleep_lock);
    esp_pm_lock_acquire(maximum_frequency_lock);
    start_stages();
    convert_canvas(canvas);
    end_stage("convert");

    hardware_reset();
    write_command(0x12);
    wait_until_idle();
    // The panel has no external temperature sensor, which is selected after reset.
    WRITE(0x18, 0x80);
    end_stage("reset");

    if (mode == EPD_REFRESH_FAST) {
        // NOTE: The LUT is selected by the temperature. Loading it for a high temperature selects
        // a short waveform, as the sample code from Elecrow does for its fast refresh.
        WRITE(0x22, 0xB1);
        write_command(0x20);
        wait_until_idle();
        WRITE(0x1A, FAST_REFRESH_TEMPERATURE, 0x00);
        WRITE(0x22, 0x91);
        write_command(0x20);
        wait_until_idle();
        end_stage("fast LUT");
    }

    set_primary_window();
    set_secondary_window();
    write_ram(panel_ram, 0x24, 0xA4);
    end_stage("BW RAM");

    if (mode == EPD_REFRESH_PARTIAL) {
        refresh_partially(partial_again_count, partial_again_scope);
    } else {
        // The 3-color waveform reads the RED RAM as red pixels, so it is read as 0. The controllers are cascaded.
        WRITE(0x21, 0x40, 0x10);
        if (mode == EPD_REFRESH_FAST) {
            // Drive the display with the LUT loaded above.
            WRITE(0x22, 0xC7);
        } else {
            // Load the temperature and the LUT, and drive the display.
            WRITE(0x22, 0xF7);
        }
        write_command(0x20);
        wait_until_idle();
        end_stage("drive");
        // The image becomes the old one of the next partial refresh.
        write_old_image();
    }

    // Deep sleep mode 1 keeps the RAM contents.
    WRITE(0x10, 0x01);
    vTaskDelay(pdMS_TO_TICKS(5));
    end_stage("sleep");

    log_stages();
    esp_pm_lock_release(maximum_frequency_lock);
    esp_pm_lock_release(no_sleep_lock);
    return ESP_OK;
}

void epd_hold_for_deep_sleep(void)
{
    // NOTE: The power pin switches the panel's ground, and keeps the panel powered in its own deep sleep, which
    // keeps the image. The other pins stay as they are rather than float.
    for (int index = 0; index < sizeof(kept_pins) / sizeof(kept_pins[0]); index++) {
        if (kept_pins[index] != PIN_BUSY) {
            gpio_hold_en(kept_pins[index]);
        }
    }
}
