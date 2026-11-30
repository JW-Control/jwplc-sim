# Curso JWPLC Basic · Lección 63 · Proyecto: el pozo en JW Cloud

## Qué vas a aprender

- JW Cloud muestra el equipo desde cualquier lugar sin abrir puertos en el router.
- `addBool()`, `addNumber()` y `addAlarm()` declaran; `set()` y `alarm()` actualizan.
- Sin red, las muestras esperan y se mandan al volver.

## Qué conectar

- I0.0: flotador B1, pide agua (NA).
- I0.1: térmico F1, contacto 95-96 (NC).
- I0.2: parada de emergencia ES (NC).
- Q0.0: contactor KM1.
- Q0.1: piloto H1 de falla.
- Cable de red a un router con internet.

## Cómo probarlo

1. Pega el token del equipo en `TOKEN` y sube el programa con el cable a internet.
2. El Monitor Serie pasa a «JW Cloud: EN LINEA» y los envíos suben cada 10 s.
3. En la app JW Cloud, entra a Equipos JWPLC: mueve B1 y abre el térmico; la alarma llega al celular.

## Para practicar

- Suma a este proyecto la hora de internet de la lección 59 (bomba en espera en hora punta) y publica en la nube una variable «En hora punta».

## En JWPLC Sim

<!-- La clase de la wiki está escrita para el equipo físico; en el Sim, su sección «Súbelo y pruébalo» se reemplaza por esta. -->

1. Pega el token de un equipo de prueba y pulsa **Ejecutar**: el Sim sale a internet por la PC (el cifrado TLS lo hace la PC) y el pozo simulado aparece en la app igual que la placa. Mueve **B1**, **F1** y **ES** desde sus símbolos. Sin token válido, el Monitor Serie lo dice y las muestras quedan esperando.

```text
Lección 63: el pozo en JW Cloud
JW Cloud: EN LINEA, 3 envíos
```
