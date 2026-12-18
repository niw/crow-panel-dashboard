#pragma once

#include <stdint.h>
#include <time.h>

#include "cJSON.h"

#define MAX_UTC_OFFSETS 16

// The UTC offset that applies from each UTC time, in order.
typedef struct {
    int count;
    int64_t from[MAX_UTC_OFFSETS];
    int32_t seconds[MAX_UTC_OFFSETS];
} utc_offsets_t;

void utc_offsets_parse(const cJSON *json, utc_offsets_t *offsets);

// The UTC offset at `now`, as web/shared/time-zone.ts tells it.
int32_t utc_offset_at(const utc_offsets_t *offsets, time_t now);
