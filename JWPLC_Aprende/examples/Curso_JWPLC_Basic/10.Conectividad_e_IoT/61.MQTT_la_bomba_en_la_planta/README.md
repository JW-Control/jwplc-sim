# Curso JWPLC Basic · Lección 61 · MQTT: la bomba en el sistema de la planta

## Qué vas a aprender

- MQTT junta a todos los equipos en un broker, por temas.
- `publish()` manda un dato; con `true` queda retenido. `subscribe()` y `received()` traen las órdenes.
- El último deseo avisa si el equipo se cae; la seguridad sigue siendo por cable.

## Qué conectar

- I0.0: selector S1 de marcha local.
- Q0.0: contactor KM1.
- Cable de red a la red del broker.

## Cómo probarlo

1. Cambia `BROKER` por la IP de la PC con Mosquitto y sube el programa.
2. En la PC: `mosquitto_sub -h <broker> -t "pozo1/#" -v` muestra lo que publica el JWPLC.
3. Manda `mosquitto_pub -h <broker> -t pozo1/bomba/orden -m ON`: KM1 arranca y se publica `pozo1/bomba/marcha 1`.

## Para practicar

- Agrega el térmico F1 en `I0.1` (NC) y publica `pozo1/bomba/falla` retenido cuando cambie; con falla, ignora la orden remota.

## En JWPLC Sim

<!-- La clase de la wiki está escrita para el equipo físico; en el Sim, su sección «Súbelo y pruébalo» se reemplaza por esta. -->

1. En la PC instala Mosquitto (o abre Node-RED) y pulsa **Ejecutar**: el JWPLC simulado ve a la PC como `192.168.250.1`, que es el valor de `BROKER`. Los mensajes se ven con `mosquitto_sub` igual que con la placa.

```text
Lección 61: la bomba por MQTT
MQTT: CONECTADO
Bomba en marcha
```
