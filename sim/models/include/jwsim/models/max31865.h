// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Convertidor RTD a digital MAX31865 (SPI, modos 1 y 3) con una PT100.
//
// Modelo por registros contra la hoja de datos de Maxim (19-6478 Rev 3):
// ver sim/models/max31865/MODEL.md. La resistencia del sensor la fija la
// placa o la escena (set_resistance / set_temperature); un sensor abierto o
// en corto se modela con set_open() / set_short().
#ifndef JWSIM_MODELS_MAX31865_H
#define JWSIM_MODELS_MAX31865_H

#include <array>
#include <cstdint>

#include "jwsim/devices.h"
#include "jwsim/models/persist.h"

namespace jwsim::models {

class MAX31865 : public SPITarget {
 public:
  enum Reg : uint8_t { CFG = 0x00, RTD_MSB = 0x01, RTD_LSB = 0x02, HFT_MSB = 0x03, HFT_LSB = 0x04,
                       LFT_MSB = 0x05, LFT_LSB = 0x06, FAULT = 0x07 };
  // Bits del registro de fallas (tabla 7 de la hoja de datos).
  static constexpr uint8_t F_HIGH = 0x80, F_LOW = 0x40, F_REFIN_HI = 0x20, F_REFIN_LO = 0x10,
                           F_RTDIN_LO = 0x08, F_OV_UV = 0x04;

  // rref: resistencia de referencia de la placa (400 Ω en las placas de
  // Playing With Fusion para PT100; 430 Ω en otras); r0: 100 Ω (PT100).
  explicit MAX31865(double rref = 400.0, double r0 = 100.0);

  void set_resistance(double ohm);
  void set_temperature(double celsius);  // Callendar-Van Dusen (IEC 60751)
  void set_open();   // sensor desconectado: el ADC satura
  void set_short();  // sensor en corto: ~0 Ω
  double resistance() const { return r_; }
  static double pt_resistance(double celsius, double r0 = 100.0);

  uint8_t reg(uint8_t a) const { return regs_[a & 7]; }
  uint16_t adc_code() const;  // código de 15 bits que mediría ahora

  void spi_select(bool selected) override;
  uint8_t spi_transfer(uint8_t mosi) override;

  void save_warm(StateWriter &w) const;
  void load_warm(StateReader &r);

 private:
  void convert();  // actualiza RTD y fallas con la resistencia actual
  void write_reg(uint8_t a, uint8_t v);

  std::array<uint8_t, 8> regs_{};
  double rref_, r0_, r_;
  bool open_ = false;
  bool selected_ = false;
  int phase_ = 0;
  bool writing_ = false;
  uint8_t addr_ = 0;
};

} // namespace jwsim::models

#endif
