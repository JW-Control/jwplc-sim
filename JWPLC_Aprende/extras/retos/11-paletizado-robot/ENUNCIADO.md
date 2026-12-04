# Ejercicio 11 · Paletizado con robot KUKA

**Nivel 3.** Una cinta trae cajas de cartón hasta un tope, donde las toma un robot industrial KUKA KR 60-3 (controlador KR C4) y las deja en un pallet de 2 × 3 cajas. El robot guarda sus trayectorias en su propio programa (JW_CELDA): tu JWPLC Basic no mueve los ejes, decide **qué** hace el robot y **cuándo**, hablándole por Ethernet.

## Cómo se habla con el robot

El KR C4 tiene KUKAVARPROXY, un servidor en el puerto 7000 que deja leer y escribir sus variables. Está en la IP 192.168.250.30. En la carpeta del programa tienes `RobotKuka.h`, que ya hace la conexión:

```cpp
robot.conectado();                     // true si hay conexión (si no, la intenta)
robot.escribir("JW_PROG", 1);          // escribe una variable INT
robot.escribirBool("JW_START", true);  // escribe una variable BOOL
robot.leerBool("JW_FIN");              // lee una variable BOOL
robot.leerEntero("JW_FALLA");          // lee una variable INT
```

Cada lectura y escritura es un pedido por la red: haz las lecturas una vez cada 100 ms, no en cada vuelta de `loop()`.

| Variable | Quién la escribe | Qué significa |
|---|---|---|
| `JW_PROG` | JWPLC | Programa a correr: 1 = tomar la caja de la toma y dejarla en el pallet |
| `JW_START` | JWPLC | TRUE arranca `JW_PROG` (el robot la vuelve a FALSE) |
| `JW_OCUPADO` | robot | TRUE mientras corre un programa |
| `JW_FIN` | robot | TRUE al terminar el programa; tú la vuelves a FALSE |
| `JW_TOMA_LIBRE` | robot | TRUE cuando la pinza salió de la toma (o ya subió la caja por encima de las de la cinta) |
| `JW_FALLA` | robot | 0 sin falla, 2 pallet lleno, 4 paro de emergencia |
| `JW_ACUSAR` | JWPLC | TRUE borra la falla |

## Lo que debe hacer tu programa

1. **Robot en línea.** H1 (Q0_1) encendido mientras hay conexión con el robot y no hay falla.
2. **Marcha y paro.** S1 (I0_0) arranca el ciclo; S2 (I0_1, contacto NC) lo detiene: la cinta para y el robot termina la caja que lleva.
3. **Cinta.** Con el ciclo en marcha, M1 (Q0_0) mueve la cinta y se detiene cuando B2 (I0_2) ve una caja en la toma. Además, la cinta **no se mueve mientras `JW_TOMA_LIBRE` está en FALSE**: las cajas llegan en fila, una pegada a la otra, y si la cinta avanza mientras el robot levanta la de adelante, la siguiente choca con ella. Es el enclavamiento «zona del robot libre» de las celdas reales. Como margen de seguridad, conviene esperar además unos 2 s desde que B2 deja de ver la caja antes de volver a mover la cinta.
4. **Robot.** Con una caja en la toma y el robot libre (`JW_OCUPADO` en FALSE), escribe `JW_PROG = 1` y `JW_START = TRUE`, **una sola vez por caja**. Cuando el robot termina (`JW_FIN` en TRUE), vuelve `JW_FIN` a FALSE: así la cinta trae la caja siguiente.
5. **Fallas del robot.** Si `JW_FALLA` es distinta de 0, la cinta se detiene, H1 se apaga y H2 (Q0_2) parpadea (400 ms encendido, 400 ms apagado). Escribe en el monitor serie una línea `FALLA <número>`, por ejemplo `FALLA 2`.
6. **Acuse.** Con una falla, S1 escribe `JW_ACUSAR = TRUE` y el ciclo sigue. El programa que dio la falla no terminó: pídelo de nuevo cuando haya una caja en la toma.

Con el pallet lleno el robot no se mueve: queda en reposo y responde `JW_FALLA = 2` al siguiente `JW_START`.

## Para probar en el simulador

- En la Planta 3D ves la cinta, el robot y el pallet. El frente del KR C4 flota a la derecha con el programa, la falla y las cajas en el pallet.
- **Pallet lleno:** deja correr el ciclo hasta la sexta caja. Pulsa «Pallet» en el frente del KR C4 (cambia el pallet) y luego S1.
- **Paro de emergencia:** el botón rojo del frente del KR C4 (o «Paro de emergencia» en el inspector de R1). Tu programa debe detener la cinta y hacer parpadear H2.
- La arquitectura 05 («Celda de paletizado con robot KUKA») es la celda completa, con cargador neumático y modo punto a punto. Úsala para ver un programa terminado, después de resolver el reto.
