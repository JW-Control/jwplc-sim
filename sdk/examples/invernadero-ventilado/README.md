# Ejemplo: invernadero con 5 extractores y JWPLC Laundry

Tablero de ventilación de un invernadero armado con dos **componentes
propios** (`jwcomp/1`) y equipos incluidos del Sim. Es un bosquejo de
comportamiento: el Laundry no corre su firmware real, sino la lógica acordada.

| Carpeta / archivo | Qué es |
|---|---|
| `componentes/invernadero-ventilado/` | Planta: hora del día, sol, temperatura exterior y 2 PT100 (B1 centro, B2 extractores) |
| `componentes/jwplc-laundry-ventilacion/` | JWPLC Laundry con la lógica de 2 grupos, Auto/0/Manual y alarma |
| `escena/borrador.json` | Borrador corto de la escena (`scene build`) |
| `escena/invernadero_ventilado.jwsim` | Escena generada (27 equipos, 94 cables) |
| `probar-escena.mjs` | Banco de prueba por consola |

## Tablero

- **Fuerza:** L1 230 VAC → Q0 2P 16 A C → Q1 diferencial 25 A 30 mA.
- **Extractores:** QM1–QM5 guardamotor 1–1,6 A (ajuste 1,3 A; fase en serie por los 3 polos). KM1 = grupo 1 (M2, M4) y KM2 = grupo 2 (M1, M3, M5).
- **Mando:** Q4 1P 2 A. Laundry Q1/Q2 → selector SA1/SA2 en I (Auto) → bobina. En II (Manual) → contacto del temporizador cíclico KT1 → la misma bobina. En 0, nada.
- **Señales:** auxiliar 13-14 de cada guardamotor a I1–I5 (24 VDC). H1/H2 verdes por el auxiliar de cada contactor; H3 roja (Q3) y zumbador HA1 (Q4) de alarma.

## Lógica del Laundry

- Grupo 1: ON 26 °C / OFF 24 °C. Grupo 2: ON 30 °C / OFF 28 °C, 5 s después del grupo 1. Usa la mayor de las dos PT100 válidas.
- Reposo mínimo de 3 min por grupo antes de volver a arrancar.
- Modo por tiempo (interruptor `modo`): enciende «minutos ON» cada «periodo».
- Sin ninguna PT100 válida enciende los dos grupos y da alarma. Un guardamotor disparado también da alarma.

## Hora del día

El invernadero arranca a la «Hora al iniciar» (8:00 por defecto). El sol
sigue un seno entre la salida (5:30) y la puesta (18:30); el deslizador
«Cielo despejado» lo baja en días nublados. La temperatura exterior va de
la mínima (≈ 3 a. m.) a la máxima (≈ 3 p. m.). Con la velocidad ×60 de la
app, un día dura 24 minutos.

## Cómo usarlo

PowerShell, desde la carpeta de jwplc-sim:

```powershell
node cli/jwsim-cli.mjs device component sdk\examples\invernadero-ventilado\componentes\invernadero-ventilado --link
node cli/jwsim-cli.mjs device component sdk\examples\invernadero-ventilado\componentes\jwplc-laundry-ventilacion --link
node scripts/app.mjs
```

En la app, **Archivo › Abrir** `escena\invernadero_ventilado.jwsim`.

Prueba por consola (Auto, disparo de QM3, 0 y Manual; ~10 s):

```powershell
node sdk/examples/invernadero-ventilado/probar-escena.mjs
node sdk/examples/invernadero-ventilado/probar-escena.mjs --dia
```

`--dia` agrega 24 h en Auto (unos minutos). El banco también falla si un
contactor da un pulso de menos de 1 s, el mismo tipo de golpe que el Sim
encontró en el lavado del JWPLC Laundry.

## Simplificaciones

- El Laundry lee la posición del selector directamente (`SA1.position`). En
  el tablero real va un segundo bloque NA a una DI de 24 V.
- El temporizador del Sim es simétrico y llega a 300 s (5 min ON / 5 min OFF).
  Un temporizador asimétrico real permite tiempos distintos.
- Los componentes usan pasos de 1 s (`stepMs`), suficiente para un termostato
  y mucho más rápido para simular días completos.
