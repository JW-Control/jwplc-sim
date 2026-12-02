// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
#include "jwsim/models/st7920.h"

#include <algorithm>

namespace jwsim::models {

ST7920::ST7920(Net *reset_n) : ST7920(reset_n, Colors{}) {}

ST7920::ST7920(Net *reset_n, Colors colors) : colors_(colors) {
  reset();
  if (reset_n) {
    reset_n->on_change([this](Net &, bool level) {
      if (!level) reset();  // /RST en bajo: estado inicial (la GDRAM no se borra)
    });
  }
}

void ST7920::reset() {
  re_ = false;
  graphic_ = false;
  display_on_ = false;
  addr_step_ = 0;
  row_ = word_ = 0;
  byte_hi_ = true;
  phase_ = 0;
  mark_all();
}

void ST7920::spi_select(bool selected) {
  // CS en bajo reinicia la trama serie (hoja de datos: «When CS is low the
  // serial counter and data are reset»).
  if (!selected) phase_ = 0;
}

uint8_t ST7920::spi_transfer(uint8_t mosi) {
  // El ST7920 no tiene salida en modo serie solo escritura (SID): MISO libre.
  // Los bytes de datos llevan el nibble bajo en 0; un byte con unos en el
  // nibble bajo es un sincronismo nuevo (11111 RW RS 0) aunque la trama
  // anterior siga abierta (U8g2 manda 0xF8 antes de cada comando sin bajar CS).
  if (mosi & 0x0F) phase_ = 0;
  switch (phase_) {
    case 0:
      // Sincronismo: cinco unos, RW, RS, 0.
      valid_ = (mosi & 0xF9) == 0xF8;
      rw_ = mosi & 0x04;
      rs_ = mosi & 0x02;
      phase_ = valid_ ? 1 : 0;
      break;
    case 1:
      hi_ = mosi & 0xF0;
      phase_ = 2;
      break;
    default: {
      const uint8_t b = static_cast<uint8_t>(hi_ | (mosi >> 4));
      phase_ = 1;  // con CS en alto puede seguir otro byte del mismo tipo
      if (!rw_) {
        if (rs_) data(b);
        else instruction(b);
      }
      break;
    }
  }
  return 0xFF;
}

void ST7920::instruction(uint8_t ins) {
  // FUNCTION SET (001 DL X RE G 0... ): cambia RE y, con RE = 1, el bit G.
  if ((ins & 0xE0) == 0x20) {
    const bool re = ins & 0x04;
    if (re && re_) {
      const bool g = ins & 0x02;
      if (g != graphic_) {
        graphic_ = g;
        mark_all();
      }
    }
    re_ = re;
    return;
  }
  if (re_) {
    // Juego extendido. SET GDRAM ADDRESS (1 AC6..AC0): primero la fila
    // (vertical, 0..31) y después la palabra (horizontal, 0..15).
    if (ins & 0x80) {
      if (addr_step_ == 0) {
        row_ = ins & 0x1F;
        addr_step_ = 1;
      } else {
        word_ = ins & 0x0F;
        addr_step_ = 0;
        byte_hi_ = true;
      }
    }
    // STANDBY, SCROLL, REVERSE: sin efecto en la GDRAM.
    return;
  }
  // Juego básico.
  if (ins == 0x01) {          // DISPLAY CLEAR: borra la DDRAM (texto), no la GDRAM
    addr_step_ = 0;
    return;
  }
  if ((ins & 0xF8) == 0x08) { // DISPLAY CONTROL (00001 D C B)
    const bool on = ins & 0x04;
    if (on != display_on_) {
      display_on_ = on;
      mark_all();
    }
    return;
  }
}

void ST7920::data(uint8_t b) {
  if (!re_) return;  // en el juego básico los datos van a la DDRAM (texto): no se modela
  if (byte_hi_) {
    pending_ = b;
    byte_hi_ = false;
    return;
  }
  byte_hi_ = true;
  gdram_[static_cast<size_t>(row_) * kWords + word_] = static_cast<uint16_t>((pending_ << 8) | b);
  ++words_written_;
  mark_word(row_, word_);
  // El contador de direcciones avanza en horizontal y vuelve a 0 tras 15.
  word_ = (word_ + 1) & 0x0F;
}

bool ST7920::pixel_on(int x, int y) const {
  if (x < 0 || y < 0 || x >= kWidth || y >= kHeight) return false;
  const int row = y & 31;
  const int word = (x >> 4) + (y >= 32 ? 8 : 0);
  const uint16_t w = gdram_[static_cast<size_t>(row) * kWords + word];
  return (w >> (15 - (x & 15))) & 1;
}

uint16_t ST7920::view_pixel(int x, int y) const {
  const bool on = display_on_ && graphic_ && pixel_on(x, y);
  return on ? colors_.on : colors_.off;
}

void ST7920::mark_word(int row, int word) {
  const int x = (word & 7) * 16;
  const int y = row + (word >= 8 ? 32 : 0);
  dx0_ = std::min(dx0_, x);
  dy0_ = std::min(dy0_, y);
  dx1_ = std::max(dx1_, x + 15);
  dy1_ = std::max(dy1_, y);
}

void ST7920::mark_all() {
  dx0_ = dy0_ = 0;
  dx1_ = kWidth - 1;
  dy1_ = kHeight - 1;
}

bool ST7920::take_dirty(int &x, int &y, int &w, int &h) {
  if (dx1_ < dx0_ || dy1_ < dy0_) return false;
  x = dx0_;
  y = dy0_;
  w = dx1_ - dx0_ + 1;
  h = dy1_ - dy0_ + 1;
  dx0_ = dy0_ = 1 << 30;
  dx1_ = dy1_ = -1;
  return true;
}

void ST7920::save_warm(StateWriter &w) const {
  for (uint16_t v : gdram_) w.u16(v);
  w.u8(static_cast<uint8_t>(re_ | (graphic_ << 1) | (display_on_ << 2)));
  w.u8(static_cast<uint8_t>(row_));
  w.u8(static_cast<uint8_t>(word_));
}

void ST7920::load_warm(StateReader &r) {
  for (auto &v : gdram_) v = r.u16();
  const uint8_t f = r.u8();
  re_ = f & 1;
  graphic_ = f & 2;
  display_on_ = f & 4;
  row_ = r.u8() & 31;
  word_ = r.u8() & 15;
  addr_step_ = 0;
  byte_hi_ = true;
  phase_ = 0;
  mark_all();
}

} // namespace jwsim::models
