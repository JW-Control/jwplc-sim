<!-- Copia de la wiki (wiki/curso-jwplc-basic/unidad-10/62-avisos-por-http.mdx). Se edita en la wiki y se trae con: node scripts/importar-wiki-curso.mjs -->

# Lección 62: Avisos por HTTP: el térmico avisa solo

**Nivel:** intermedio · **Tiempo:** unos 40 minutos · **Necesitas:** la lección [58](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/58-cable-o-wifi/) y la [53](https://jw-control.com/wiki/curso-jwplc-basic/unidad-9/53-realimentacion-del-contactor/)

Cuando el térmico de la bomba dispara de madrugada, nadie se entera hasta que el reservorio se vacía. El JWPLC puede **avisar** apenas pasa, a cualquier servicio que reciba un mensaje por la web.

## Webhook: una dirección que recibe avisos

Un **webhook** es una dirección web que espera mensajes. Node-RED, n8n o Make la crean en un minuto y, con lo que llega, mandan un WhatsApp, un correo o escriben una fila en una planilla. El JWPLC solo tiene que hacer un **POST** con los datos en **JSON**:

```json
{"equipo":"pozo1","falla":true,"texto":"Térmico de la bomba disparado"}
```

| Momento | Qué hace el programa |
|---|---|
| El térmico se abre | Para la bomba y manda el aviso de falla |
| El servidor responde 200 | Aviso entregado |
| No hay red o no responde | Reintenta cada 10 s |
| El térmico vuelve | Manda el aviso de normalizado |

`JWPLC_HTTP` también hace `get()` y sirve para `https://` (con cifrado) para hablar con servicios de internet.

## Lo que necesitas

- El JWPLC Basic en la red (lección 58).
- Un webhook: Node-RED con un nodo «http in» (POST /alarma), n8n o Make.
- La bomba con su relé térmico F1.

## Conexiones

1. **`I0.0`**: selector S1 de marcha.
2. **`I0.1`**: contacto 95-96 (NC) del térmico F1, desde +24 V.
3. **`Q0.0`**: contactor KM1.
4. Cable de red a la red del servidor.

## El programa

> [!NOTE] El ejemplo
> El mismo programa viene en la librería JWPLC_Aprende de JWPLC Sim: Curso_JWPLC_Basic → 10.Conectividad_e_IoT → 62.Avisos_por_HTTP. Necesita el package 2.1.0-alpha.19 o posterior, que trae JWPLC_HTTP.

<!-- programa -->

> [!TIP] Pruébalo en JWPLC Sim
> Si aún no tienes la placa, corre este programa en [JWPLC Sim](https://jw-control.com/herramientas/jwplc-sim/), el simulador gratuito del JWPLC Basic: en **Aprender**, Unidad 10, lección 62.

## Cómo funciona el programa

### Detectar el cambio

```cpp
if (falla != fallaAntes)
```

El aviso se arma en el flanco, como en la lección 07: uno al disparar y otro al volver, no uno por vuelta del `loop()`.

### Mandar el aviso

```cpp
JWPLC_HTTP.post(WEBHOOK, json);
```

`post()` no espera la respuesta: la manda una tarea aparte. `busy()` dice si todavía hay una petición en curso.

### Ver si llegó

```cpp
if (JWPLC_HTTP.done())
```

`done()` avisa una vez cuando terminó; `ok()` dice si el servidor respondió bien, `code()` el código HTTP y `errorString()` el motivo si falló.

## Súbelo y pruébalo

1. Arma en Node-RED el flujo «http in» (POST /alarma) → «debug» → «http response» y pon su dirección en `WEBHOOK`.
2. Sube el programa, arranca con S1 y abre el contacto del térmico.
3. En la pestaña debug de Node-RED aparece el JSON; el Monitor Serie dice «Aviso enviado: HTTP 200».

```text
Lección 62: avisos del pozo por HTTP
FALLA: térmico disparado
Aviso enviado: HTTP 200
```

## Si algo no funciona

- **«No se pudo avisar (SIN RED)»:** el JWPLC no tiene IP: revisa la lección 58.
- **Responde 404:** la ruta del webhook no coincide: en Node-RED tiene que ser POST y la misma ruta que en `WEBHOOK`.

## Para practicar

- **Aviso con horas:** agrega al JSON las horas de trabajo de la bomba (como en la lección 54), para que el aviso diga cuánto venía trabajando cuando falló.

## Resumen

- Un webhook recibe avisos por HTTP y los pasa a WhatsApp, correo o una planilla.
- `post()` manda sin detener el programa; `done()`, `ok()` y `code()` dicen cómo terminó.
- Se avisa en el flanco y se reintenta si no hubo respuesta.

En la siguiente lección, [Proyecto: el pozo en JW Cloud](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/63-proyecto-el-pozo-en-jw-cloud/), seguimos conectando el pozo.
