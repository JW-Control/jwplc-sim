<!-- Copia de la wiki (wiki/curso-jwplc-basic/unidad-10/58-cable-o-wifi.mdx). Se edita en la wiki y se trae con: node scripts/importar-wiki-curso.mjs -->

# Lección 58: Cable o WiFi: una sola red para todo

**Nivel:** intermedio · **Tiempo:** unos 30 minutos · **Necesitas:** la lección [46](https://jw-control.com/wiki/curso-jwplc-basic/unidad-8/46-la-red-del-tablero/)

El pozo de la lección 57 ya protege su bomba, cuenta horas y registra fallas. Ahora el dueño quiere saber de ella sin ir al pozo: ver la hora exacta, avisos al celular, el tablero de la planta. Todo eso pasa por la red, y en esta unidad la red tiene un solo nombre: **`JWPLC_Red`**.

## Una red, dos caminos

El JWPLC Basic tiene Ethernet (el W5500 del tablero) y WiFi (la radio del ESP32). `JWPLC_Red` los junta: las librerías de esta unidad (`JWPLC_NTP`, `JWPLC_MQTT`, `JWPLC_HTTP`, `JWPLC_MDNS`, `JWPLC_Web` y `JWPLC_Cloud`) salen por ella y no les importa por dónde.

| Modo | Llamada | Cuándo |
|---|---|---|
| Solo cable | `JWPLC_Red.useEthernet()` | Tablero con cable al switch (lo más estable) |
| Solo WiFi | `JWPLC_Red.useWiFi()` | Donde no llega el cable |
| Automático | `JWPLC_Red.useAuto()` | Cable si está conectado; si se desconecta, WiFi |

Para WiFi se agrega la librería `JWPLC_WiFi` y se conecta con el nombre y la clave de la red:

```cpp
#include <JWPLC_WiFi.h>
JWPLC_WiFi.connect("MiRed", "MiClave");
JWPLC_Red.useAuto();
```

`connect()` no espera: el programa sigue y la red queda lista sola, y vuelve a conectar si el router se reinicia. Si el tablero no tiene a quién preguntarle la clave, `JWPLC_WiFi.startAccessPoint()` abre una red propia con un código QR (ejemplo `02.WiFi_Punto_Acceso_QR` de la librería).

> [!TIP] El tablero manda, no la red
> La bomba se maneja con sus entradas aunque la red se caiga. La red informa y recibe órdenes, pero nunca es la única forma de parar o arrancar.

## Lo que necesitas

- El JWPLC Basic con cable de red al router (DHCP), como en la lección 46.
- El selector S1 y el contactor KM1 de la bomba de la lección 57.
- Para WiFi: el nombre y la clave de tu red.

## Conexiones

1. **`I0.0`**: selector S1 de la bomba, contacto NA desde +24 V.
2. **`Q0.0`**: bobina del contactor KM1.
3. Cable de red al router o al switch (o nada, si vas por WiFi).

## El programa

> [!NOTE] El ejemplo
> El mismo programa viene en la librería JWPLC_Aprende de JWPLC Sim: Curso_JWPLC_Basic → 10.Conectividad_e_IoT → 58.Cable_o_WiFi. Necesita el package 2.1.0-alpha.19 o posterior, que trae JWPLC_Red y JWPLC_WiFi.

<!-- programa -->

> [!TIP] Pruébalo en JWPLC Sim
> Si aún no tienes la placa, corre este programa en [JWPLC Sim](https://jw-control.com/herramientas/jwplc-sim/), el simulador gratuito del JWPLC Basic: en **Aprender**, Unidad 10, lección 58.

## Cómo funciona el programa

### Elegir la red

```cpp
JWPLC_Red.useEthernet();
```

Con esto, todas las librerías de red salen por el cable. Cambiar a `useAuto()` o `useWiFi()` es lo único que hace falta para usar WiFi.

### Saber si hay red

```cpp
const bool red = JWPLC_Red.isReady();
```

`isReady()` es verdadero cuando la red tiene IP. `activeName()` dice por dónde sale («Ethernet» o «WiFi») y `localIP()` la dirección.

### El estado completo

```cpp
JWPLC_Red.printStatus(Serial);
```

Escribe en una línea el modo, por dónde sale, si el cable está conectado y el estado del WiFi. Es lo primero que se mira cuando algo de red no anda.

## Súbelo y pruébalo

1. Sube el programa y abre el Monitor Serie a 115200.
2. Con el cable conectado sale «Red lista por Ethernet» y la IP.
3. Desconecta el cable: sale «Sin red: la bomba sigue en local» y S1 sigue manejando KM1.

```text
Lección 58: la red del pozo
Red lista por Ethernet: 192.168.1.50
Red: modo Ethernet | sale por: Ethernet | cable: sí | WiFi: no incluida
```

## Si algo no funciona

- **Nunca sale «Red lista»:** revisa el cable, el LED del puerto y que el router dé DHCP (lección 46).
- **Con WiFi no conecta:** `printStatus()` dice CLAVE INCORRECTA o RED NO ENCONTRADA; el JWPLC solo usa redes de 2,4 GHz.

## Para practicar

- **Cable o WiFi:** agrega `JWPLC_WiFi` con tu red, cambia a `useAuto()` y desconecta el cable con el programa corriendo: la línea de estado debe pasar a «sale por: WiFi» sin reiniciar el equipo.

## Resumen

- `JWPLC_Red` es la red de todas las librerías de esta unidad.
- `useEthernet()`, `useWiFi()` o `useAuto()` eligen el camino; el resto del programa no cambia.
- La máquina nunca depende de la red para parar o arrancar.

En la siguiente lección, [La hora de internet](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/59-la-hora-de-internet/), seguimos conectando el pozo.
