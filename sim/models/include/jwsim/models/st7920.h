// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Controlador de LCD gráfico ST7920 (128×64) en modo serie (PSB = 0).
//
// Modelo por registros contra la hoja de datos de Sitronix (V4.0, «Serial
// interface» e «Instruction set»): ver sim/models/st7920/MODEL.md. Lo usa
// cualquier placa con un GLCD 128×64 de este controlador (p. ej. U8g2
// U8G2_ST7920_128X64_*_HW_SPI).
//
// En modo serie el pin CS (RS) es activo en ALTO; el SPIBus selecciona con
// CS activo en bajo, así que la placa conecta aquí una red invertida.
#ifndef JWSIM_MODELS_ST7920_H
#define JWSIM_MODELS_ST7920_H

#include <array>
#include <cstdint>

#include "jwsim/devices.h"
#include "jwsim/models/persist.h"

namespace jwsim::models {

class ST7920 : public SPITarget {
 public:
  static constexpr int kWidth = 128, kHeight = 64;
  // GDRAM: 32 filas × 16 palabras de 16 bits (256 × 32 px); la mitad
  // inferior de la pantalla (filas 32..63) está en las palabras 8..15.
  static constexpr int kRows = 32, kWords = 16;

  struct Colors {
    uint16_t on = 0x10A2;   // píxel encendido (RGB565): casi negro
    uint16_t off = 0x8E62;  // fondo con luz de fondo verde amarillenta
  };

  // reset_n: pin /RST (activo en bajo), opcional.
  ST7920(Net *reset_n, Colors colors);
  explicit ST7920(Net *reset_n = nullptr);

  int view_width() const { return kWidth; }
  int view_height() const { return kHeight; }
  uint16_t view_pixel(int x, int y) const;
  bool pixel_on(int x, int y) const;  // estado lógico del píxel (GDRAM)

  bool take_dirty(int &x, int &y, int &w, int &h);
  uint64_t frames() const { return words_written_; }

  bool display_on() const { return display_on_; }
  bool graphic_on() const { return graphic_; }
  bool extended() const { return re_; }

  void spi_select(bool selected) override;
  uint8_t spi_transfer(uint8_t mosi) override;

  void save_warm(StateWriter &w) const;
  void load_warm(StateReader &r);

 private:
  void reset();
  void instruction(uint8_t ins);
  void data(uint8_t b);
  void mark_word(int row, int word);
  void mark_all();

  std::array<uint16_t, kRows * kWords> gdram_{};
  Colors colors_;
  // Trama serie: sincronismo (11111 RW RS 0) + nibble alto + nibble bajo.
  int phase_ = 0;
  bool rs_ = false, rw_ = false, valid_ = false;
  uint8_t hi_ = 0;
  // Registros.
  bool re_ = false;        // juego de instrucciones extendido
  bool graphic_ = false;   // G: muestra la GDRAM
  bool display_on_ = false;
  int addr_step_ = 0;      // 0: espera fila (vertical), 1: espera palabra (horizontal)
  int row_ = 0, word_ = 0;
  bool byte_hi_ = true;    // la GDRAM se escribe en pares de bytes
  uint8_t pending_ = 0;
  int dx0_ = 1 << 30, dy0_ = 1 << 30, dx1_ = -1, dy1_ = -1;
  uint64_t words_written_ = 0;
};

} // namespace jwsim::models

#endif
