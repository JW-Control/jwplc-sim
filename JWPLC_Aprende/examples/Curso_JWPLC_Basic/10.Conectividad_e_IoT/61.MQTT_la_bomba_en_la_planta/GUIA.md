<!-- Copia de la wiki (wiki/curso-jwplc-basic/unidad-10/61-mqtt-la-bomba-en-la-planta.mdx). Se edita en la wiki y se trae con: node scripts/importar-wiki-curso.mjs -->

# Lección 61: MQTT: la bomba en el sistema de la planta

**Nivel:** intermedio · **Tiempo:** unos 45 minutos · **Necesitas:** la lección [58](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/58-cable-o-wifi/)

La planta ya tiene una sala de control con Node-RED y un tablero en pantalla grande. No quieren un panel por cada equipo: quieren que todos los equipos **hablen el mismo idioma**. En la industria ese idioma suele ser **MQTT**.

## Publicar y suscribirse

En MQTT nadie le habla directo a nadie: todos le hablan a un **broker** (un servidor como Mosquitto). Cada mensaje va a un **tema**, un nombre con barras como una carpeta. El que quiere un dato se **suscribe** a su tema; el que lo tiene lo **publica**.

| Tema | Quién publica | Qué lleva |
|---|---|---|
| `pozo1/bomba/marcha` | el JWPLC | 1 o 0, retenido |
| `pozo1/bomba/horas` | el JWPLC | horas de trabajo, cada 10 s |
| `pozo1/bomba/orden` | la sala de control | «ON» u «OFF» |
| `pozo1/estado` | el broker | «offline» si el JWPLC se cae sin avisar |

Un mensaje **retenido** queda guardado en el broker: quien se suscriba después lo recibe igual. El **último deseo** (`setWill`) es un mensaje que el broker publica solo si el equipo desaparece.

> [!WARNING] El broker no es una parada de emergencia
> La orden remota es una comodidad. La parada segura sigue siendo por cable, como en la lección 52.

## Lo que necesitas

- El JWPLC Basic en la red (lección 58).
- Un broker MQTT en la red: Mosquitto en una PC, o Node-RED con Aedes.
- El selector S1 y el contactor KM1 de la bomba.

## Conexiones

1. **`I0.0`**: selector S1 de marcha local.
2. **`Q0.0`**: contactor KM1.
3. Cable de red a la red del broker.

## El programa

> [!NOTE] El ejemplo
> El mismo programa viene en la librería JWPLC_Aprende de JWPLC Sim: Curso_JWPLC_Basic → 10.Conectividad_e_IoT → 61.MQTT_la_bomba_en_la_planta. Necesita el package 2.1.0-alpha.19 o posterior, que trae JWPLC_MQTT.

<!-- programa -->

> [!TIP] Pruébalo en JWPLC Sim
> Si aún no tienes la placa, corre este programa en [JWPLC Sim](https://jw-control.com/herramientas/jwplc-sim/), el simulador gratuito del JWPLC Basic: en **Aprender**, Unidad 10, lección 61.

## Cómo funciona el programa

### Conectar al broker

```cpp
JWPLC_MQTT.setServer(BROKER, 1883);
```

La IP del broker y el puerto (1883 sin cifrar). `subscribe()` dice qué temas escuchar y `begin()` arranca; la conexión y la reconexión van solas.

### Recibir órdenes

```cpp
while (JWPLC_MQTT.received())
```

Cada mensaje que llegó se lee con `topic()` y `message()`. El `while` vacía la cola en cada vuelta del `loop()`.

### Publicar el estado

```cpp
JWPLC_MQTT.publish("pozo1/bomba/marcha", marcha, true);
```

El tercer argumento `true` lo deja retenido. Se publica solo cuando cambia, para no llenar la red de mensajes iguales.

## Súbelo y pruébalo

1. Cambia `BROKER` por la IP de la PC con Mosquitto y sube el programa.
2. En la PC: `mosquitto_sub -h <broker> -t "pozo1/#" -v` muestra lo que publica el JWPLC.
3. Manda `mosquitto_pub -h <broker> -t pozo1/bomba/orden -m ON`: KM1 arranca y se publica `pozo1/bomba/marcha 1`.

```text
Lección 61: la bomba por MQTT
MQTT: CONECTADO
Orden remota: ON
Bomba en marcha
```

## Si algo no funciona

- **Se queda en SIN RED o CONECTANDO:** revisa la IP del broker y que el puerto 1883 esté abierto en el firewall de la PC.
- **La orden no hace nada:** el tema tiene que ser exactamente `pozo1/bomba/orden` y el mensaje `ON` u `OFF`, en mayúsculas.

## Para practicar

- **Falla por MQTT:** agrega el térmico F1 en `I0.1` (NC) y publica `pozo1/bomba/falla` retenido cuando cambie; con falla, ignora la orden remota.

## Resumen

- MQTT junta a todos los equipos en un broker, por temas.
- `publish()` manda un dato; con `true` queda retenido. `subscribe()` y `received()` traen las órdenes.
- El último deseo avisa si el equipo se cae; la seguridad sigue siendo por cable.

En la siguiente lección, [Avisos por HTTP](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/62-avisos-por-http/), seguimos conectando el pozo.
