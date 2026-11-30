# Curso JWPLC Basic · Lección 58 · Cable o WiFi: una sola red para todo

## Qué vas a aprender

- `JWPLC_Red` es la red de todas las librerías de esta unidad.
- `useEthernet()`, `useWiFi()` o `useAuto()` eligen el camino; el resto del programa no cambia.
- La máquina nunca depende de la red para parar o arrancar.

## Qué conectar

- I0.0: selector S1 de la bomba, contacto NA desde +24 V.
- Q0.0: bobina del contactor KM1.
- Cable de red al router o al switch (o nada, si vas por WiFi).

## Cómo probarlo

1. Sube el programa y abre el Monitor Serie a 115200.
2. Con el cable conectado sale «Red lista por Ethernet» y la IP.
3. Desconecta el cable: sale «Sin red: la bomba sigue en local» y S1 sigue manejando KM1.

## Para practicar

- Agrega `JWPLC_WiFi` con tu red, cambia a `useAuto()` y desconecta el cable con el programa corriendo: la línea de estado debe pasar a «sale por: WiFi» sin reiniciar el equipo.

## En JWPLC Sim

<!-- La clase de la wiki está escrita para el equipo físico; en el Sim, su sección «Súbelo y pruébalo» se reemplaza por esta. -->

1. Pulsa **Ejecutar**: el JWPLC simulado tiene red por cable y sale «Red lista por Ethernet». El WiFi no se simula todavía; en el Sim se usa siempre `useEthernet()`.

```text
Lección 58: la red del pozo
Red lista por Ethernet: 192.168.250.10
```
