// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
#include "jwsim/models/max31865.h"

#include <algorithm>
#include <cmath>

namespace jwsim::models {

namespace {
// Coeficientes de Callendar-Van Dusen (IEC 60751).
constexpr double kA = 3.9083e-3, kB = -5.775e-7, kC = -4.183e-12;
} // namespace

MAX31865::MAX31865(double rref, double r0) : rref_(rref), r0_(r0), r_(r0) {
  // Valores de encendido (tabla 1): HFT = 0xFFFF, LFT = 0x0000.
  regs_[HFT_MSB] = regs_[HFT_LSB] = 0xFF;
  convert();
}

double MAX31865::pt_resistance(double t, double r0) {
  double r = r0 * (1 + kA * t + kB * t * t);
  if (t < 0) r += r0 * kC * (t - 100) * t * t * t;
  return r;
}

void MAX31865::set_resistance(double ohm) {
  open_ = false;
  r_ = std::max(0.0, ohm);
  convert();
}

void MAX31865::set_temperature(double c) { set_resistance(pt_resistance(c, r0_)); }

void MAX31865::set_open() {
  open_ = true;
  convert();
}

void MAX31865::set_short() { set_resistance(0.0); }

uint16_t MAX31865::adc_code() const {
  // ADC = R_RTD / R_REF × 2^15 (ecuación 2); satura en 0x7FFF.
  if (open_) return 0x7FFF;
  const double code = std::floor(r_ / rref_ * 32768.0);
  return static_cast<uint16_t>(std::clamp(code, 0.0, 32767.0));
}

void MAX31865::convert() {
  const uint16_t code = adc_code();
  const uint16_t hft = static_cast<uint16_t>((regs_[HFT_MSB] << 8 | regs_[HFT_LSB]) >> 1);
  const uint16_t lft = static_cast<uint16_t>((regs_[LFT_MSB] << 8 | regs_[LFT_LSB]) >> 1);
  uint8_t fault = regs_[FAULT];
  if (code > hft) fault |= F_HIGH;
  if (code < lft) fault |= F_LOW;
  // Sensor abierto: la entrada de fuerza queda por encima de 0,85 × VBIAS.
  if (open_) fault |= F_REFIN_LO | F_RTDIN_LO;
  regs_[FAULT] = fault;
  // El bit 0 del LSB indica una falla (tabla 5).
  const uint16_t rtd = static_cast<uint16_t>(code << 1 | (fault ? 1 : 0));
  regs_[RTD_MSB] = static_cast<uint8_t>(rtd >> 8);
  regs_[RTD_LSB] = static_cast<uint8_t>(rtd & 0xFF);
}

void MAX31865::write_reg(uint8_t a, uint8_t v) {
  switch (a) {
    case CFG:
      // Bit 1 (fault status clear) se autoborra y limpia el registro de fallas.
      if (v & 0x02) regs_[FAULT] = 0;
      regs_[CFG] = static_cast<uint8_t>(v & ~0x22);  // D5 (1-shot) y D1 se autoborran
      convert();
      break;
    case HFT_MSB: case HFT_LSB: case LFT_MSB: case LFT_LSB:
      regs_[a] = v;
      break;
    default:
      break;  // RTD y FAULT son de solo lectura
  }
}

void MAX31865::spi_select(bool selected) {
  if (selected == selected_) return;
  selected_ = selected;
  phase_ = 0;
  // Conversión automática (modo auto, D6 = 1): el valor queda disponible
  // en la siguiente lectura.
  if (!selected) convert();
}

uint8_t MAX31865::spi_transfer(uint8_t mosi) {
  if (!selected_) return 0xFF;
  if (phase_++ == 0) {
    writing_ = mosi & 0x80;
    addr_ = mosi & 0x7F;
    return 0xFF;
  }
  // La dirección avanza tras cada byte (de 0x07 vuelve a 0x00 en lectura).
  const uint8_t a = addr_ & 7;
  addr_ = static_cast<uint8_t>((addr_ + 1) & 7);
  if (writing_) {
    write_reg(a, mosi);
    return 0xFF;
  }
  return regs_[a];
}

void MAX31865::save_warm(StateWriter &w) const {
  w.bytes(regs_.data(), regs_.size());
}

void MAX31865::load_warm(StateReader &r) {
  r.bytes(regs_.data(), regs_.size());
  convert();
}

} // namespace jwsim::models
