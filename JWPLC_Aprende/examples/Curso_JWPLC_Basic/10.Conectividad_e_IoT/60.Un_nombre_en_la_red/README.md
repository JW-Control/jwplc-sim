# Curso JWPLC Basic · Lección 60 · Un nombre en la red: pozo1.local

## Qué vas a aprender

- `JWPLC_MDNS.begin("pozo1")` hace que el equipo responda a `pozo1.local`.
- El panel se abre por nombre aunque el router cambie la IP.
- Cada equipo de la misma red necesita un nombre distinto.

## Qué conectar

- I0.0: selector S1 de la bomba.
- Q0.0: contactor KM1.
- Cable de red al router.

## Cómo probarlo

1. Sube el programa y abre el Monitor Serie a 115200.
2. En el navegador de la PC o del celular escribe `http://pozo1.local`.
3. Entra con el código de primer ingreso y mueve S1: «Bomba en marcha» y «Arranques» cambian en vivo.

## Para practicar

- Si tienes dos equipos (o el Sim y la placa), dale a cada uno su nombre y su título de panel, y abre los dos a la vez desde el celular.

## En JWPLC Sim

<!-- La clase de la wiki está escrita para el equipo físico; en el Sim, su sección «Súbelo y pruébalo» se reemplaza por esta. -->

1. Pulsa **Ejecutar**: el nombre `pozo1.local` funciona dentro del Sim, y el panel se abre en la dirección que indica el panel **Compilación** («puerto 80 del PLC en …»).

```text
Lección 60: el pozo con nombre
[JWPLC_Web] Primer ingreso: abrir el panel y escribir el codigo 534141
Panel web: http://pozo1.local
```
