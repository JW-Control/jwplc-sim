# Modelo MAX31865

Convertidor RTD a digital de Maxim Integrated para PT100/PT1000, por SPI
(modos 1 y 3). Referencia: **MAX31865 datasheet 19-6478 Rev 3**.
Implementación: [`max31865.cpp`](max31865.cpp), interfaz
[`../include/jwsim/models/max31865.h`](../include/jwsim/models/max31865.h).

La resistencia del sensor la fija la placa o la escena (`set_resistance`,
`set_temperature` con Callendar-Van Dusen de IEC 60751, `set_open`,
`set_short`). La resistencia de referencia es de la placa (400 Ω en las
placas PT100 de Playing With Fusion, 430 Ω en otras).

## Comportamiento modelado

| # | Comportamiento | Sección del datasheet | Estado | Prueba |
|---|---|---|---|---|
| 1 | Código ADC de 15 bits = R_RTD / R_REF × 2^15 en RTD MSB/LSB (bit 0 = falla) | Ecuación 2; tabla 5 | Modelado | `fila1_codigo_adc_100_ohm` |
| 2 | PT100 por temperatura con Callendar-Van Dusen | IEC 60751 (referencia del datasheet) | Modelado | `fila2_temperatura_pt100` |
| 3 | Sensor abierto: el ADC satura (0x7FFF) y se marcan fallas de REFIN-/RTDIN- | Fault detection; tabla 7 | Modelado | `fila3_sensor_abierto_satura_y_falla` |
| 4 | Las fallas quedan retenidas hasta escribir el bit 1 (fault status clear) de configuración, que se autoborra | Configuration register | Modelado | `fila4_borrado_de_fallas` |
| 5 | Umbrales HFT/LFT: código por encima o por debajo marca la falla alta o baja | Fault threshold registers | Modelado | `fila5_umbrales` |
| 6 | La dirección avanza tras cada byte en lecturas y escrituras de varios bytes | Serial interface | Modelado | `fila6_lectura_consecutiva_autoincrementa` |

## Supuestos y límites

- La conversión está siempre al día (como el modo automático, D6 = 1): no
  se modela el tiempo de conversión de 1-shot ni el filtro de 50/60 Hz.
- No se modelan VBIAS apagado ni la secuencia de detección de fallas por
  ciclos (D3:D2).
