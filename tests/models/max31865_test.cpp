// SPDX-FileCopyrightText: 2026 JW Control
// SPDX-License-Identifier: GPL-3.0-or-later
// Tests del modelo MAX31865, sin firmware: una prueba por fila de
// sim/models/max31865/MODEL.md (mismas transacciones que PwFusion_MAX31865).
#include <cmath>

#include "jwsim/devices.h"
#include "jwsim/models/max31865.h"
#include "test_util.h"

using jwsim::Net;
using jwsim::SPIBus;
using jwsim::models::MAX31865;

namespace {

struct Fixture {
  SPIBus bus{"VSPI"};
  Net cs{"CS_RTD", true};
  MAX31865 rtd{400.0};
  Fixture() { bus.attach(cs, &rtd); }
  void write(uint8_t reg, uint8_t v) {
    cs.drive(false);
    bus.transfer(reg | 0x80);
    bus.transfer(v);
    cs.drive(true);
  }
  uint16_t read16(uint8_t reg) {
    cs.drive(false);
    bus.transfer(reg);
    uint16_t v = static_cast<uint16_t>(bus.transfer(0) << 8);
    v |= bus.transfer(0);
    cs.drive(true);
    return v;
  }
  uint8_t read8(uint8_t reg) {
    cs.drive(false);
    bus.transfer(reg);
    uint8_t v = bus.transfer(0);
    cs.drive(true);
    return v;
  }
};

} // namespace

TEST(fila1_codigo_adc_100_ohm) {
  Fixture f;
  f.write(MAX31865::CFG, 0xD2);
  // 100 Ω / 400 Ω × 32768 = 8192.
  CHECK_EQ(f.read16(MAX31865::RTD_MSB) >> 1, 8192);
  CHECK_EQ(f.read8(MAX31865::FAULT), 0);
}

TEST(fila2_temperatura_pt100) {
  Fixture f;
  f.rtd.set_temperature(60.0);
  // IEC 60751: 60 °C = 123,24 Ω.
  CHECK(std::fabs(f.rtd.resistance() - 123.24) < 0.01);
  const uint16_t code = f.read16(MAX31865::RTD_MSB) >> 1;
  CHECK(std::fabs(code * 400.0 / 32768.0 - 123.24) < 0.02);
}

TEST(fila3_sensor_abierto_satura_y_falla) {
  Fixture f;
  f.rtd.set_open();
  const uint16_t raw = f.read16(MAX31865::RTD_MSB);
  CHECK_EQ(raw >> 1, 0x7FFF);
  CHECK_EQ(raw & 1, 1);
  CHECK(f.read8(MAX31865::FAULT) != 0);
}

TEST(fila4_borrado_de_fallas) {
  Fixture f;
  f.rtd.set_open();
  f.rtd.set_resistance(110.0);
  CHECK(f.read8(MAX31865::FAULT) != 0);  // la falla queda retenida
  f.write(MAX31865::CFG, 0xD2);          // bit 1: fault status clear
  CHECK_EQ(f.read8(MAX31865::FAULT), 0);
  CHECK_EQ(f.read16(MAX31865::RTD_MSB) & 1, 0);
}

TEST(fila5_umbrales) {
  Fixture f;
  // HFT = 50 °C según PwFusion: ((50 + 256) × 32) << 1 = código 9792.
  f.write(MAX31865::HFT_MSB, static_cast<uint8_t>((9792 << 1) >> 8));
  f.write(MAX31865::HFT_LSB, static_cast<uint8_t>((9792 << 1) & 0xFF));
  f.rtd.set_resistance(150.0);  // código 12288 > 9792
  CHECK(f.read8(MAX31865::FAULT) & MAX31865::F_HIGH);
}

TEST(fila6_lectura_consecutiva_autoincrementa) {
  Fixture f;
  f.cs.drive(false);
  f.bus.transfer(MAX31865::CFG);
  f.bus.transfer(0);
  const uint8_t msb = f.bus.transfer(0);
  f.cs.drive(true);
  CHECK_EQ(msb, f.rtd.reg(MAX31865::RTD_MSB));
}

int main() { return run_all_tests("max31865"); }
