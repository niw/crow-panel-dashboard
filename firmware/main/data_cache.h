#pragma once

#include <time.h>

// The responses that widgets fetch from their data URLs. The cache stores the bodies in flash and each URL's
// next fetch time in RTC memory, so both last through deep sleep. See DataDefinition in web/shared/widget-definition.ts.

// Reads the cached responses.
void data_cache_load(void);

// Starts an update, in which each URL that the screen uses is passed to data_cache_use.
void data_cache_begin(void);

// Fetches the URL when it is not cached yet or it is due, which needs the network.
void data_cache_use(const char *url, int refresh_seconds);

// Forgets the URLs that the update did not use.
void data_cache_end(void);

// Makes every URL due, so that the next update fetches them all again.
void data_cache_expire(void);

// The response body of the URL, or NULL when it has not loaded.
const char *data_cache_get(const char *url);

// When the first URL is due again, in UTC seconds, or 0 when there is none.
time_t data_cache_next_due(void);
