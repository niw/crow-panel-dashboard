#include "firmware_info.h"

#include <stdio.h>

#include "esp_app_desc.h"

const char *firmware_version(void)
{
    return esp_app_get_description()->version;
}

// NOTE: esp_app_get_elf_sha256() cuts the hex to CONFIG_APP_RETRIEVE_LEN_ELF_SHA characters, 9 by default, which
// cannot name a build, so the whole SHA-256 is encoded here.
void firmware_sha256(char sha256[FIRMWARE_SHA256_SIZE])
{
    const esp_app_desc_t *app = esp_app_get_description();
    for (size_t index = 0; index < sizeof(app->app_elf_sha256); index++) {
        snprintf(&sha256[index * 2], 3, "%02x", app->app_elf_sha256[index]);
    }
}
