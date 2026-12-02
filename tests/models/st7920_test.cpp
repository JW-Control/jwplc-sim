// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Tests del modelo ST7920 (modo serie), sin firmware: una prueba por fila de
// sim/models/st7920/MODEL.md.
#include <vector>

#include "jwsim/devices.h"
#include "jwsim/models/st7920.h"
#include "test_util.h"

using jwsim::Net;
using jwsim::SPIBus;
using jwsim::models::ST7920;

namespace {

struct Fixture {
  SPIBus bus{"HSPI"};
  Net csn{"GLCD_CSn", true}, rst{"RST", true};
  ST7920 lcd{&rst};
  Fixture() { bus.attach(csn, &lcd); }
  // Trama serie como u8x8_byte_arduino_2nd_hw_spi + ST7920 (CS activo en alto
  // en el LCD = csn en bajo en el bus).
  void send(bool rs, std::vector<uint8_t> bytes) {
    csn.drive(false);
    bus.transfer(rs ? 0xFA : 0xF8);
    for (uint8_t b : bytes) {
      bus.transfer(b & 0xF0);
      bus.transfer(static_cast<uint8_t>(b << 4));
    }
    csn.drive(true);
  }
  void graphics_on() {
    send(false, {0x30, 0x0C, 0x34, 0x36});  // básico, display on, extendido, G = 1
  }
};

} // namespace

TEST(fila1_trama_serie_y_display_on) {
  Fixture f;
  CHECK(!f.lcd.display_on());
  f.send(false, {0x0C});
  CHECK(f.lcd.display_on());
  f.send(false, {0x08});
  CHECK(!f.lcd.display_on());
}

TEST(fila2_modo_grafico_con_re) {
  Fixture f;
  f.send(false, {0x36});  // RE pasa a 1 pero G solo se acepta con RE ya en 1
  CHECK(f.lcd.extended());
  CHECK(!f.lcd.graphic_on());
  f.send(false, {0x36});
  CHECK(f.lcd.graphic_on());
}

TEST(fila3_gdram_mitad_superior_e_inferior) {
  Fixture f;
  f.graphics_on();
  // Fila 5, palabra 2 (x 32..47, y 5): 0x8001 -> píxeles x=32 y x=47.
  f.send(false, {0x80 | 5, 0x80 | 2});
  f.send(true, {0x80, 0x01});
  CHECK(f.lcd.pixel_on(32, 5));
  CHECK(f.lcd.pixel_on(47, 5));
  CHECK(!f.lcd.pixel_on(33, 5));
  // Palabra 8 = mitad inferior: y = 32 + fila.
  f.send(false, {0x80 | 5, 0x80 | 8});
  f.send(true, {0x80, 0x00});
  CHECK(f.lcd.pixel_on(0, 37));
}

TEST(fila4_autoincremento_horizontal) {
  Fixture f;
  f.graphics_on();
  f.send(false, {0x80, 0x80});
  std::vector<uint8_t> row(32, 0);
  row[30] = 0x00;
  row[31] = 0x01;  // palabra 15 = x 127 en la mitad inferior (y 32)
  f.send(true, row);
  CHECK(f.lcd.pixel_on(127, 32));
  CHECK(!f.lcd.pixel_on(127, 0));
}

TEST(fila5_colores_y_zona_cambiada) {
  Fixture f;
  int x, y, w, h;
  CHECK(f.lcd.take_dirty(x, y, w, h));  // tras el reset: toda la pantalla
  f.graphics_on();
  f.lcd.take_dirty(x, y, w, h);
  f.send(false, {0x80 | 3, 0x80 | 1});
  f.send(true, {0xFF, 0xFF});
  CHECK(f.lcd.take_dirty(x, y, w, h));
  CHECK_EQ(x, 16);
  CHECK_EQ(y, 3);
  CHECK_EQ(w, 16);
  CHECK_EQ(h, 1);
  CHECK(f.lcd.view_pixel(20, 3) != f.lcd.view_pixel(0, 0));
}

TEST(fila6_reset_conserva_gdram) {
  Fixture f;
  f.graphics_on();
  f.send(false, {0x80, 0x80});
  f.send(true, {0x80, 0x00});
  f.rst.drive(false);
  f.rst.drive(true);
  CHECK(!f.lcd.display_on());
  CHECK(f.lcd.pixel_on(0, 0));  // la GDRAM no se borra con /RST
}

TEST(fila7_sincronismo_sin_bajar_cs) {
  Fixture f;
  // Varios comandos en la misma selección, cada uno con su 0xF8 (U8g2).
  f.csn.drive(false);
  for (uint8_t c : {0x0C, 0x34, 0x36, 0x36}) {
    f.bus.transfer(0xF8);
    f.bus.transfer(c & 0xF0);
    f.bus.transfer(static_cast<uint8_t>(c << 4));
  }
  f.csn.drive(true);
  CHECK(f.lcd.display_on());
  CHECK(f.lcd.graphic_on());
}

int main() { return run_all_tests("st7920"); }
