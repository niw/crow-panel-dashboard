#pragma once

#include "canvas.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

// Shows test patterns and refreshes the display with the buttons, without the network, to measure and look at the
// refreshes. It does not return, and Exit restarts the device.
void test_mode_run(canvas_t *canvas, QueueHandle_t button_queue);
