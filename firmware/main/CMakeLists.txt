idf_component_register(
    SRCS
        "main.c"
        "buttons.c"
        "cache.c"
        "canvas.c"
        "font.c"
        "data_cache.c"
        "epd.c"
        "firmware_info.c"
        "http_fetch.c"
        "images.c"
        "network.c"
        "provisioning.c"
        "screen_client.c"
        "screens.c"
        "script.c"
        "settings.c"
        "test_mode.c"
        "utc_offsets.c"
        "xml_data.c"
    INCLUDE_DIRS "."
    REQUIRES
        bt
        esp_app_format
        esp_driver_gpio
        esp_driver_spi
        esp_driver_uart
        esp_http_client
        esp_netif
        esp_rom
        esp_timer
        esp_wifi
        espressif__cjson
        espressif__expat
        lua
        mbedtls
        nvs_flash
)

# NOTE: The font comes from the web app's, with the generator that made it, so that both draw the same glyphs.
set(font_source "${PROJECT_DIR}/../web/shared/fonts/font-noto-sans-jp.json")
set(font_generator "${PROJECT_DIR}/../tools/generate_font.py")
set(font_binary "${CMAKE_CURRENT_BINARY_DIR}/dashboard_font.bin")
idf_build_get_property(python PYTHON)
add_custom_command(OUTPUT "${font_binary}"
    COMMAND "${python}" "${font_generator}" "${font_source}" --firmware "${font_binary}"
    DEPENDS "${font_source}" "${font_generator}"
    VERBATIM)
target_add_binary_data(${COMPONENT_LIB} "${font_binary}" BINARY)
