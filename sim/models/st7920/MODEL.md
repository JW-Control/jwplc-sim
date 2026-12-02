# Modelo ST7920

Controlador de LCD gráfico 128×64 de Sitronix, en **modo serie** (PSB = 0).
Referencia: **ST7920 datasheet V4.0** (Sitronix), secciones «Serial
interface» e «Instruction set». Implementación: [`st7920.cpp`](st7920.cpp),
interfaz [`../include/jwsim/models/st7920.h`](../include/jwsim/models/st7920.h).

Lo usa cualquier placa con un GLCD 128×64 de este controlador manejado por
SPI (por ejemplo U8g2 `U8G2_ST7920_128X64_*_HW_SPI`). El driver es el código
bajo prueba.

## Comportamiento modelado

| # | Comportamiento | Sección del datasheet | Estado | Prueba |
|---|---|---|---|---|
| 1 | Trama serie: sincronismo `11111 RW RS 0`, nibble alto (`DDDD0000`), nibble bajo (`DDDD0000`); DISPLAY CONTROL `00001DCB` prende o apaga la pantalla | Serial interface; Display control | Modelado | `fila1_trama_serie_y_display_on` |
| 2 | FUNCTION SET: RE elige el juego extendido; el bit G (mostrar la GDRAM) solo se acepta con RE ya en 1 | Function set (RE = 1) | Modelado | `fila2_modo_grafico_con_re` |
| 3 | SET GDRAM ADDRESS en dos escrituras: fila (0..31) y palabra horizontal (0..15); las palabras 8..15 son la mitad inferior (filas 32..63) | Set graphic RAM address; GDRAM map | Modelado | `fila3_gdram_mitad_superior_e_inferior` |
| 4 | Los datos se escriben de a 16 bits (dos bytes) y el contador avanza en horizontal (15 → 0) | Write RAM | Modelado | `fila4_autoincremento_horizontal` |
| 5 | Zona cambiada por escritura (la interfaz redibuja solo eso); píxel encendido = oscuro sobre luz de fondo | — | Modelado | `fila5_colores_y_zona_cambiada` |
| 6 | /RST: vuelve al juego básico con la pantalla apagada; la GDRAM no se borra | Reset | Modelado | `fila6_reset_conserva_gdram` |
| 7 | Varios comandos en la misma selección, cada uno con su sincronismo (U8g2 manda `0xF8` sin bajar CS): un byte con unos en el nibble bajo siempre es un sincronismo | Serial interface | Modelado | `fila7_sincronismo_sin_bajar_cs` |

## Supuestos y límites

- **CS activo en alto.** En modo serie el pin RS/CS del ST7920 selecciona en
  alto; el `SPIBus` del simulador selecciona en bajo, así que la placa
  conecta el modelo a una red invertida del GPIO de CS.
- **Texto (DDRAM/CGRAM) no se modela**: U8g2 dibuja todo en la GDRAM. Los
  datos que llegan en el juego básico se descartan.
- Lectura (RW = 1), scroll vertical, reverse y standby no se modelan.
