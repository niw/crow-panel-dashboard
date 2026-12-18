#include "utc_offsets.h"

void utc_offsets_parse(const cJSON *json, utc_offsets_t *offsets)
{
    offsets->count = 0;
    const cJSON *offset;
    cJSON_ArrayForEach(offset, json)
    {
        if (offsets->count == MAX_UTC_OFFSETS) {
            break;
        }
        const cJSON *from = cJSON_GetArrayItem(offset, 0);
        const cJSON *seconds = cJSON_GetArrayItem(offset, 1);
        if (!cJSON_IsNumber(from) || !cJSON_IsNumber(seconds) || from->valuedouble < 0 ||
            from->valuedouble > 9007199254740991.0 || seconds->valuedouble < -86400 || seconds->valuedouble > 86400) {
            continue;
        }
        offsets->from[offsets->count] = (int64_t)from->valuedouble;
        offsets->seconds[offsets->count] = (int32_t)seconds->valuedouble;
        offsets->count++;
    }
}

int32_t utc_offset_at(const utc_offsets_t *offsets, time_t now)
{
    int32_t offset = offsets->count == 0 ? 0 : offsets->seconds[0];
    for (int index = 0; index < offsets->count; index++) {
        if (offsets->from[index] <= (int64_t)now) {
            offset = offsets->seconds[index];
        }
    }
    return offset;
}
