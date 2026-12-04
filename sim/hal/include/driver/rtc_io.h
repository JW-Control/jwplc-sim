// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Sustituto de driver/rtc_io.h de ESP-IDF. Hay sketches que lo incluyen
// sin usarlo (p. ej. para el deep sleep, que el simulador no ofrece): solo
// declara los tipos y las funciones de consulta, que no tocan hardware.
#pragma once

#include <stdbool.h>

#include "driver/gpio.h"
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
  RTC_GPIO_MODE_INPUT_ONLY,
  RTC_GPIO_MODE_OUTPUT_ONLY,
  RTC_GPIO_MODE_INPUT_OUTPUT,
  RTC_GPIO_MODE_DISABLED,
  RTC_GPIO_MODE_OUTPUT_OD,
  RTC_GPIO_MODE_INPUT_OUTPUT_OD,
} rtc_gpio_mode_t;

// Pines con función RTC en el ESP32 (hoja de datos, tabla de IO_MUX/RTC).
static inline bool rtc_gpio_is_valid_gpio(gpio_num_t n) {
  switch ((int)n) {
    case 0: case 2: case 4: case 12: case 13: case 14: case 15: case 25: case 26: case 27:
    case 32: case 33: case 34: case 35: case 36: case 37: case 38: case 39: return true;
    default: return false;
  }
}

#ifdef __cplusplus
}
#endif
