# Curso JWPLC Basic · Lección 62 · Avisos por HTTP: el térmico avisa solo

## Qué vas a aprender

- Un webhook recibe avisos por HTTP y los pasa a WhatsApp, correo o una planilla.
- `post()` manda sin detener el programa; `done()`, `ok()` y `code()` dicen cómo terminó.
- Se avisa en el flanco y se reintenta si no hubo respuesta.

## Qué conectar

- I0.0: selector S1 de marcha.
- I0.1: contacto 95-96 (NC) del térmico F1, desde +24 V.
- Q0.0: contactor KM1.
- Cable de red a la red del servidor.

## Cómo probarlo

1. Arma en Node-RED el flujo «http in» (POST /alarma) → «debug» → «http response» y pon su dirección en `WEBHOOK`.
2. Sube el programa, arranca con S1 y abre el contacto del térmico.
3. En la pestaña debug de Node-RED aparece el JSON; el Monitor Serie dice «Aviso enviado: HTTP 200».

## Para practicar

- Agrega al JSON las horas de trabajo de la bomba (como en la lección 54), para que el aviso diga cuánto venía trabajando cuando falló.

## En JWPLC Sim

<!-- La clase de la wiki está escrita para el equipo físico; en el Sim, su sección «Súbelo y pruébalo» se reemplaza por esta. -->

1. Abre Node-RED en la PC y pulsa **Ejecutar**: el JWPLC simulado ve a la PC como `192.168.250.1`, así que `WEBHOOK` ya apunta a ella. Abre el contacto del térmico **F1** desde su símbolo.

```text
Lección 62: avisos del pozo por HTTP
FALLA: térmico disparado
Aviso enviado: HTTP 200
```
