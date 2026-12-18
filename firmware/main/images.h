#pragma once

#include <stdint.h>

// The images that the screen's widgets draw with draw.image, kept between fetches so that each is fetched only when
// its version changes. Their pixels are rows padded to whole bytes, where the most significant bit is the leftmost
// pixel and bits set to 1 are ink. See web/shared/bitmap.ts.
typedef struct {
    int width;
    int height;
    const uint8_t *pixels;
} image_t;

// Reads the images that the cache keeps.
void images_load(void);

// Starts an update, in which each image that the screen uses is passed to images_use.
void images_begin(void);

// Fetches the pixels of the image from the server when they are not cached in the version yet, which needs the
// network.
void images_use(const char *server_url, const char *id, int width, int height, int64_t version);

// Forgets the images that the update did not use.
void images_end(void);

// The image with the ID, or NULL when it has not loaded.
const image_t *images_find(const char *id);
