<!-- Copia de la wiki (wiki/curso-jwplc-basic/unidad-10/63-proyecto-el-pozo-en-jw-cloud.mdx). Se edita en la wiki y se trae con: node scripts/importar-wiki-curso.mjs -->

# Lección 63: Proyecto: el pozo en JW Cloud

**Nivel:** avanzado · **Tiempo:** unos 50 minutos · **Necesitas:** la lección [57](https://jw-control.com/wiki/curso-jwplc-basic/unidad-9/57-proyecto-bomba-de-pozo/) y la [58](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/58-cable-o-wifi/)

El panel web y MQTT sirven dentro de la planta. Pero el dueño del pozo vive en otra ciudad y no va a abrir puertos en el router (lección 49). Para verlo desde cualquier lugar, el JWPLC se conecta a **JW Cloud**.

## El equipo llama a la nube

Con JW Cloud no se abre nada en el router: es el JWPLC el que se conecta hacia afuera, por una conexión cifrada (TLS), y manda sus datos cada 10 s. El dueño los ve en la app **JW Cloud** y las alarmas le llegan como aviso al celular.

| En el programa | En la app |
|---|---|
| `addBool("bomba", "Bomba en marcha")` | Un indicador encendido o apagado |
| `addNumber("horas", "Horas de trabajo", "h", 2)` | Un valor con unidad y 2 decimales |
| `addAlarm("F1", "Térmico de la bomba")` | Una alarma con aviso al celular |

Cada equipo tiene un **token**, una clave que JW Control entrega al dar de alta el equipo. Sin red, la librería guarda las muestras y las manda al volver.

> [!WARNING] El token es una clave
> No lo compartas ni lo subas a un repositorio público: con él, cualquiera puede mandar datos como si fuera tu equipo.

## Lo que necesitas

- El JWPLC Basic con red a internet (lección 58).
- El token del equipo en JW Cloud (lo entrega JW Control).
- La bomba de pozo de la lección 57: flotador, térmico, parada de emergencia, contactor y piloto.

## Conexiones

1. **`I0.0`**: flotador B1, pide agua (NA).
2. **`I0.1`**: térmico F1, contacto 95-96 (NC).
3. **`I0.2`**: parada de emergencia ES (NC).
4. **`Q0.0`**: contactor KM1.
5. **`Q0.1`**: piloto H1 de falla.
6. Cable de red a un router con internet.

## El programa

> [!NOTE] El ejemplo
> El mismo programa viene en la librería JWPLC_Aprende de JWPLC Sim: Curso_JWPLC_Basic → 10.Conectividad_e_IoT → 63.Proyecto_el_pozo_en_JW_Cloud. Necesita el package 2.1.0-alpha.19 o posterior, que trae JWPLC_Cloud.

<!-- programa -->

> [!TIP] Pruébalo en JWPLC Sim
> Si aún no tienes la placa, corre este programa en [JWPLC Sim](https://jw-control.com/herramientas/jwplc-sim/), el simulador gratuito del JWPLC Basic: en **Aprender**, Unidad 10, lección 63.

## Cómo funciona el programa

### Declarar lo que se manda

```cpp
JWPLC_Cloud.addNumber("horas", "Horas de trabajo", "h", 2);
```

Cada variable tiene un id corto, el nombre que lee el dueño, la unidad y los decimales. Se declaran una vez en `setup()`, antes de `begin(TOKEN)`.

### Actualizar los valores

```cpp
JWPLC_Cloud.set("bomba", bomba);
```

`set()` solo guarda el último valor; la librería decide cuándo mandarlo. Por eso se puede llamar en cada vuelta del `loop()`.

### Las alarmas

```cpp
JWPLC_Cloud.alarm("F1", termico);
```

Mientras la condición es verdadera, la alarma está activa en la app; al pasar a verdadera llega el aviso al celular.

## Súbelo y pruébalo

1. Pega el token del equipo en `TOKEN` y sube el programa con el cable a internet.
2. El Monitor Serie pasa a «JW Cloud: EN LINEA» y los envíos suben cada 10 s.
3. En la app JW Cloud, entra a Equipos JWPLC: mueve B1 y abre el térmico; la alarma llega al celular.

```text
Lección 63: el pozo en JW Cloud
JW Cloud: EN LINEA, 12 envíos
```

## Si algo no funciona

- **Dice TOKEN INVÁLIDO:** copia el token completo, sin espacios; si sigue, pide a JW Control que revise el alta del equipo.
- **«esperando red» sube y no baja:** no hay salida a internet; los datos se mandan solos cuando vuelva.

## Para practicar

- **Todo junto:** suma a este proyecto la hora de internet de la lección 59 (bomba en espera en hora punta) y publica en la nube una variable «En hora punta».

## Resumen

- JW Cloud muestra el equipo desde cualquier lugar sin abrir puertos en el router.
- `addBool()`, `addNumber()` y `addAlarm()` declaran; `set()` y `alarm()` actualizan.
- Sin red, las muestras esperan y se mandan al volver.

Con esta lección terminas la **Unidad 10** y la ruta C++ del curso hasta aquí. Vuelve al [temario](https://jw-control.com/wiki/curso-jwplc-basic/) para ver lo que viene.
