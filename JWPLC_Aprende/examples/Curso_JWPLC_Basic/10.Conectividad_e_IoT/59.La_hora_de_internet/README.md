# Curso JWPLC Basic · Lección 59 · La hora de internet: horario punta sin poner en hora

## Qué vas a aprender

- `JWPLC_NTP` trae la hora exacta de internet y corrige la zona horaria.
- `isSynced()` dice si ya hay hora; sin ella, el programa no bloquea por horario.
- Un horario que cruza la medianoche se escribe con «o»: `h >= 18 || h < 6`.

## Qué conectar

- I0.0: flotador B1, pide agua (NA desde +24 V).
- I0.1: flotador B2, nivel crítico (NA desde +24 V).
- Q0.0: contactor KM1 de la bomba.
- Q0.1: contactor de la iluminación.
- Cable de red a un router con internet.

## Cómo probarlo

1. Sube el programa con el cable a internet y abre el Monitor Serie a 115200.
2. En pocos segundos pasa de ESPERANDO HORA a EN HORA con la fecha correcta.
3. Cambia `PUNTA_DESDE` a la hora actual y súbelo de nuevo: con B1 activo la bomba espera, con B2 arranca igual.

## Para practicar

- Cuando `isSynced()` pase a verdadero, ajusta también el RTC del JWPLC (ejemplo `02.NTP_Ajustar_RTC` de la librería), para que la hora siga correcta aunque se vaya la red.

## En JWPLC Sim

<!-- La clase de la wiki está escrita para el equipo físico; en el Sim, su sección «Súbelo y pruébalo» se reemplaza por esta. -->

1. Pulsa **Ejecutar**: la consulta sale a internet por la PC y en segundos aparece EN HORA. Activa **B1** y **B2** desde sus símbolos para ver la bomba en punta.

```text
Lección 59: horario punta del pozo
30/11/2026 10:15:00 EN HORA | normal | bomba: SÍ
```
