---
name: crear-proyecto-jwsim
description: Crear o modificar un proyecto completo de JWPLC Sim (.jwsim, código Arduino .ino u OpenPLC, esquema eléctrico 2D y Planta 3D) a partir de un prompt simple usando jwsim-cli. Usar cuando pidan armar un circuito, tablero eléctrico, secuencia neumática, arranque de motor, cinta o automatización de planta en JWPLC Sim.
---

# Skill: Crear o editar un proyecto `.jwsim` robusto

Usa esta guía junto con los demás archivos de esta misma carpeta (`docs/agentes/`):
1. **[`README.md`](README.md)**: flujo obligatorio de 5 pasos y comandos CLI.
2. **[`GUIA_ESCENAS_Y_CODIGO.md`](GUIA_ESCENAS_Y_CODIGO.md)**: reglas de diseño 2D/3D, neumática con `"sensors": "compacto"`, alimentación AC/DC, tierra `PE`, plantilla `.ino` anti-parpadeo y `.jwtest.json`.
3. **[`REFERENCIA_DISPOSITIVOS.md`](REFERENCIA_DISPOSITIVOS.md)**: catálogo de los **75 dispositivos integrados** (prefijos, tamaños, bornes, variantes y salidas).

*(En Windows PowerShell usa siempre `node cli/jwsim-cli.mjs …`, nunca `npm` ni `npx` sin `.cmd`.)*

---

## 1. Cómo convertir un prompt simple en un diseño completo

Cuando el usuario pida algo breve (ej. *"hazme un arranque estrella-triángulo"*, *"secuencia A+ B+ A- C+"*, *"cinta con sensor inductivo y caja"*), **no hagas preguntas triviales**: completa el diseño aplicando ingeniería eléctrica estándar para que el proyecto funcione de inmediato al abrirlo en JWPLC Sim:

| Tipo de pedido | Equipos mínimos a incluir | Reglas clave |
|---|---|---|
| **Control base (siempre)** | `power-24vdc` (`PS1`), `jwplc-basic` (`plc`) | `PS1.+V1 -> plc.24VDC`, `PS1.-V1 -> plc.M0`, `PS1.-V1 -> plc.M1` (común de entradas). |
| **Mando y señalización** | `pushbutton-no` verde (`S1` marcha → `I0_0`), `pushbutton-nc` rojo (`S2` paro → `I0_1`), `lamp` (`H1` marcha, `H2` falla) | Si piden emergencia o es fuerza/máquina, agrega `emergency-stop` (`11-12` NC). |
| **Fuerza / motores** | `power-3ph` (`Q1`), `breaker` (`poles: "3P"`) o `motor-protector`, `contactor` (`KM`), `overload-relay` (`mount: "KM1"`), `motor-3ph` | En inversión o estrella-triángulo: enclavamiento eléctrico (NC auxiliar `21-22` con `aux: "01"`) **y** por software; térmico `95-96` NC cableado al PLC o en serie al mando. |
| **Neumática** | `compressor` (`CP1`, `supply: "propia"`), `solenoid-valve` o `solenoid-valve-2` con `"sensors": "compacto"` y `params: { air: "CP1" }` | Omite `power-230vac` si `CP1` usa `supply: "propia"`. Deja que el normalizador cree `Y1, Y2...` y `A0/A1, B0/B1...`. |
| **Tablero con AC / tierra / diferencial** | `power-230vac` o `power-3ph`, `rcd`, `breaker`, `earth-bar` (`XE1`) | Si incluyes `rcd` o `earth-bar`, **cablea el borne `PE`** de toda carcasa metálica (`power-24vdc` `MDR-60`/`NDR-120`, `transformer`, `igniter`, motores, `vfd-el`) a `XE1.PE1..PE8` (`[verde-amarillo]`). Si usas `power-24vdc` alimentada en `L/N`, asegúrate de darle 230 VAC reales. |
| **Planta 3D / transporte** | `feeder` (`AL1`), `conveyor` / `conveyor-physics` (`CV1`, `motor: "M1.speed"`, `desde: "AL1"`), `bin` (`CJ1`, `desde: "CV1"`), sensores (`sensor-inductive`, `sensor-photoelectric`) | Consulta `scene describe <tipo> --json` para ver las salidas exactas (`sensorA`, `sensorB`, `llena`, etc.) antes de enlazar `params.source`. |

---

## 2. Reglas de oro para el borrador JSON

1. **Nunca adivines tipos, bornes ni opciones `enum`:** consulta antes con:
   ```powershell
   node cli/jwsim-cli.mjs scene describe <tipo> --json
   ```
   *(No existe `"cylinder"`: usa `solenoid-valve` [5/2 monoestable] o `solenoid-valve-2` [5/2 biestable].)*
2. **Omite `x, y`:** deja que `scene build` / `scene normalize` aplique el auto-layout en grilla de **20 px** (riel DIN arriba en `y = 0`, mando abajo a la izquierda, cilindros en una fila horizontal con sus finales de carrera encima del émbolo y compresor debajo).
3. **Usa sintaxis corta de cables, colores industriales estándar y cableado sin cruces:**
   - **Misma línea = mismo color (IEC 60445 / tablero industrial):**
     - `rojo`: alimentación `+24 VDC` (positivo DC y común `+V` de contactos/sensores).
     - `azul`: retorno / común `0 VDC` (`M0`, `M1`, `-V`, retorno de bobinas/pilotos DC).
     - `marrón`: fase `L` (`230 VAC` / fuerza AC `L1, L2, L3`).
     - `celeste`: neutro `N` (`230 VAC`).
     - `verde-amarillo`: tierra de protección `PE`.
     - `naranja`: **entradas digitales al PLC** (`I0_0..I0_7`: pulsadores, selectores, finales de carrera y sensores — todas del mismo color para distinguirlas al instante).
     - `negro`: **salidas digitales del PLC / mando de actuadores y bobinas** (`Q0_0..Q0_7` → `KM`, `Y1`, `Y2`).
     - `violeta`: **señalización y avisos** (`H1`, `H2`, `stack-light`, `buzzer`).
     - `gris` / `blanco`: enclavamientos o puentes intermedios de mando.
   - **Evita cruces y telarañas sobre la bornera del PLC:**
     - **Buses de alimentación lejanos (`+24 V`, `0 V`):** no tires 4 o 6 cables largos paralelos desde `PS1` cruzando todo el tablero. Usa un enlace con **`[ref]`** hasta el primer equipo de campo y **puentes cortos en guirnalda entre vecinos** (p. ej. `PS1.+V1 -> A0.13 [rojo, ref]`, `A0.13 -> A1.13 [rojo]`, `A1.13 -> B0.13 [rojo]`; e igual en retornos `Y2.A-2 -> PS1.-V2 [azul, ref]`, `Y1.A+2 -> Y1.A-2 [azul]`).
     - **Orden en `wiring` para entradas/salidas hacia la derecha (`I0_2..I0_7`, `Q0_0..Q0_7`):** declara primero las conexiones cortas locales (`PS1 -> plc`, `S1 -> I0_0`, `S2 -> I0_1`) y luego ordena las líneas hacia los equipos de la derecha **de derecha a izquierda** (`B1.14 -> plc.I0_5` antes que `B0.14 -> plc.I0_4`, `A1.14 -> plc.I0_3`, `A0.14 -> plc.I0_2`; igual en `Q0_x`), o agrupa esos haces en `cables` multipolares (`cable:W_IN`). Así el ruteador A* asigna la pista más baja al borne más cercano a la derecha y **evita la escalera de cruces sobre la bornera verde del PLC**.
     - **Correspondencia física izquierda → derecha:** asigna los pulsadores de la izquierda a los primeros bornes (`I0_0`, `I0_1`) y los cilindros/cargas de izquierda a derecha en bornes consecutivos (`Q0_0..`).
4. **Cierra todos los retornos:** toda bobina, piloto, entrada PLC o primario de transformador debe tener ida y retorno completo; si queda abierto, `--strict` lo marcará como fallo.
5. **Planta 3D (opcional):** si el usuario pide distribución física 3D específica, usa `device.p3` (`{ "x", "z", "r" }`) y `scene.plant3d` (`grid`, `panel`, `pneuBoards`, `pieces`); en secuencias neumáticas de 4+ cilindros puedes dejar el acomodo automático (bancos de 2/3, 4 → 2+2) o definir `pneuBoards` con `size` y `layout` en múltiplos de `2,5 cm` (p. ej. un solo panel de `2,10 × 1,05 m` con `Y1, Y2` abajo y `Y3, Y4` arriba). Si no piden distribución 3D, omítelos para que la Planta 3D acomode todo automáticamente.

---

## 3. Reglas de oro para el firmware `.ino` (`JWPLC Basic`)

1. **Solo API oficial del `JWPLC Basic`:** entradas `I0_0..I0_7`, salidas `Q0_0..Q0_7` (o los bloques `I0_X` / `Q0_X`) y botones del panel `BTN_OK`, `BTN_ESC`, `BTN_UP`, `BTN_DOWN`, `BTN_LEFT`, `BTN_RIGHT` con `digitalRead()` / `digitalWrite()` y `millis()`. Las E/S del `JWPLC` ya vienen configuradas por el core (no hace falta llamar a `pinMode()`); nunca uses pines GPIO crudos.
2. **Máquina de estados no bloqueante:** usa `enum Paso { ... }` + `millis() - tPaso >= ...`. **Prohibido usar `delay()` largos** en `loop()`, porque impiden leer el botón de paro NC, el térmico o los sensores durante el ciclo.
3. **Flancos y seguridad NC:**
   - Detecta flanco ascendente en marcha (`start && !startAnt`).
   - Lee pulsadores NC y relé térmico NC como paro activo cuando caen a `LOW` (`bool paro = !digitalRead(STOP_NC);`).
   - En inversión de giro o estrella-triángulo, garantiza que las salidas opuestas nunca estén en `HIGH` en el mismo ciclo y deja un tiempo muerto (`50–100 ms` para inversión; `50–100 ms` en cambio estrella→triángulo).
   - En válvulas neumáticas **biestables** (`solenoid-valve-2`), apagar ambas bobinas en `paro` deja el émbolo bloqueado donde estaba: si el paro debe recoger los cilindros a origen, transiciona a un paso de retorno seguro (`PASO_RETORNO`, energizando la bobina `-` solo mientras `!x0`) antes de volver a `REPOSO`.
4. **Escritura única al final de `loop()` (anti-parpadeo):**
   - **Nunca** apagues todas las salidas al inicio de `loop()` para encender una después. Calcula el estado y escribe cada `Q0_x` **una sola vez** al final de `loop()`.
   - En secuencias neumáticas, agrega una retención breve (`150–250 ms`) tras alcanzar un extremo si enseguida cambia de sentido, y en retorno no reactives bobinas de cilindros que ya están en reposo (`!a0`).

---

## 4. Flujo obligatorio de verificación (no entregues sin pasar todo)

1. **Consultar dispositivos y bornes** (si usas algún equipo fuera del patrón básico):
   ```powershell
   node cli/jwsim-cli.mjs scene describe <tipo> --json
   ```
2. **Construir y validar en modo estricto (`0` errores y `0` avisos):**
   ```powershell
   node cli/jwsim-cli.mjs scene build <borrador.json> --out <carpeta_destino> --create-ino --strict --json
   ```
   *(También puedes pasar `--ino <tu_programa.ino>` para copiar directo tu firmware real a `sketch_file` en lugar de crear la plantilla vacía.)*
   Si falla, corrige el borrador JSON (revisando bornes activos, retorno de cables, `PE` si hay `rcd`/`earth-bar`, `consumers` en compresor, o enlaces `<dev>.<salida>`) y repite hasta obtener `ok: true`.
   Usa exactamente las rutas `project_file` y `sketch_file` que devuelve `scene build --json` (el slug normalizado viene de `name`, no necesariamente del nombre del borrador) y asegúrate de tener tu firmware real en `sketch_file`.
3. **Previsualizar 2D y 3D:**
   ```powershell
   node cli/jwsim-cli.mjs scene preview <proyecto.jwsim> --out <carpeta_preview> --view both --json
   ```
   Verifica `ok: true` y cero avisos de símbolos; si el entorno tiene Electron/Playwright, inspecciona `schematic-2d.png` y `plant-3d.png` para confirmar que no hay cables cruzados absurdos ni equipos mal orientados. *(Si `scene preview` devuelve error de entorno `MISSING_ORACLE_ENV`, infórmalo explícitamente.)*
4. **Co-simular el `.ino` conectado a la escena (`.jwtest.json`):**
   Crea `<proyecto>.jwtest.json` junto al `.jwsim` verificando:
   - Estado inicial en reposo (`faults: []`, salidas apagadas).
   - Arranque con pulsador (`press: true` → `false`) a partir de `~1000 ms` (para no caer dentro de la inicialización previa al primer `loop()`) y evolución esperada de motores/cilindros/temporizaciones.
   - Comprobaciones en `expect.scene.state` con `100–200 ms` de margen lejos de los bordes de carrera.
   - Paro (o falla térmica/emergencia si aplica) y regreso a estado seguro.
   Ejecuta:
   ```powershell
   node cli/jwsim-cli.mjs test <proyecto.jwtest.json> --json
   ```
   No des por terminado el proyecto hasta que `jwsim-cli test` devuelva `ok: true`.

---

## 5. Qué entregar al usuario

Responde de forma clara y concisa indicando:
1. **Tabla de E/S asignadas** (`I0_0..I0_7`, `Q0_0..Q0_7`) y equipos principales (`PS1`, `KM1`, `Y1`...).
2. **Resumen de la secuencia o lógica** implementada (tiempos, enclavamientos, seguridad).
3. **Resultado real de las verificaciones** (`scene build --strict`, `scene preview` y `jwsim-cli test`) y rutas de los archivos generados.
