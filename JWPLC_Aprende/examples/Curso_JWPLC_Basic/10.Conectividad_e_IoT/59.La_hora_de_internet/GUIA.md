<!-- Copia de la wiki (wiki/curso-jwplc-basic/unidad-10/59-la-hora-de-internet.mdx). Se edita en la wiki y se trae con: node scripts/importar-wiki-curso.mjs -->

# Lección 59: La hora de internet: horario punta sin poner en hora

**Nivel:** intermedio · **Tiempo:** unos 30 minutos · **Necesitas:** la lección [58](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/58-cable-o-wifi/) y la [19](https://jw-control.com/wiki/curso-jwplc-basic/unidad-4/19-programar-por-horario/)

En la lección 19 el riego se programaba por horario con el reloj del equipo, y en la 18 había que ponerlo en hora. En un pozo lejano nadie va a ajustar el reloj. Con red, el JWPLC le pregunta la hora a internet.

## NTP: la hora de un servidor

**NTP** (Network Time Protocol) es el servicio que usan las PC y los celulares para estar en hora. `JWPLC_NTP` le pregunta a `pool.ntp.org`, corrige la zona horaria y, entre consultas, sigue contando con el reloj interno. La consulta va en una tarea aparte: el `loop()` nunca espera a la red.

En Perú la tarifa eléctrica es más cara en **hora punta** (de 18:00 a 23:00). Una bomba que llena un reservorio puede esperar a que pase, salvo que el nivel esté crítico.

| Hora | Bomba (pide agua) | Bomba (nivel crítico) | Iluminación |
|---|---|---|---|
| 06:00 a 18:00 | marcha | marcha | apagada |
| 18:00 a 23:00 (punta) | espera | marcha | encendida |
| 23:00 a 06:00 | marcha | marcha | encendida |
| Sin hora todavía | marcha | marcha | apagada |

> [!WARNING] Sin hora, se trabaja normal
> Mientras no llega la primera respuesta, `isSynced()` es falso. El programa no bloquea la bomba por un horario que todavía no conoce.

## Lo que necesitas

- El JWPLC Basic con red a internet (lección 58).
- Flotador B1 de pedido de agua y flotador B2 de nivel crítico del reservorio.
- Contactor KM1 de la bomba y la iluminación del pozo (o solo mirar los LED de las salidas).

## Conexiones

1. **`I0.0`**: flotador B1, pide agua (NA desde +24 V).
2. **`I0.1`**: flotador B2, nivel crítico (NA desde +24 V).
3. **`Q0.0`**: contactor KM1 de la bomba.
4. **`Q0.1`**: contactor de la iluminación.
5. Cable de red a un router con internet.

## El programa

> [!NOTE] El ejemplo
> El mismo programa viene en la librería JWPLC_Aprende de JWPLC Sim: Curso_JWPLC_Basic → 10.Conectividad_e_IoT → 59.La_hora_de_internet. Necesita el package 2.1.0-alpha.19 o posterior, que trae JWPLC_NTP.

<!-- programa -->

> [!TIP] Pruébalo en JWPLC Sim
> Si aún no tienes la placa, corre este programa en [JWPLC Sim](https://jw-control.com/herramientas/jwplc-sim/), el simulador gratuito del JWPLC Basic: en **Aprender**, Unidad 10, lección 59.

## Cómo funciona el programa

### Pedir la hora

```cpp
JWPLC_NTP.begin(ZONA_HORARIA);
```

La zona va en horas respecto de UTC: −5 para Perú. Desde ahí, la librería mantiene la hora sola.

### Usar la hora

```cpp
const bool punta = enHora && h >= PUNTA_DESDE && h < PUNTA_HASTA;
```

`hour()` da la hora (0 a 23) y `isSynced()` dice si ya llegó de internet. Para el reloj de noche, el horario cruza la medianoche: por eso es `h >= 18 || h < 6`.

### Mostrarla

```cpp
Serial.print(JWPLC_NTP.timeString());
```

`dateString()` y `timeString()` la dan lista para mostrar, y `statusString()` dice EN HORA o ESPERANDO HORA.

## Súbelo y pruébalo

1. Sube el programa con el cable a internet y abre el Monitor Serie a 115200.
2. En pocos segundos pasa de ESPERANDO HORA a EN HORA con la fecha correcta.
3. Cambia `PUNTA_DESDE` a la hora actual y súbelo de nuevo: con B1 activo la bomba espera, con B2 arranca igual.

```text
Lección 59: horario punta del pozo
30/11/2026 18:30:05 EN HORA | PUNTA | bomba: NO
```

## Si algo no funciona

- **Se queda en ESPERANDO HORA:** la red no tiene salida a internet o el firewall bloquea el puerto UDP 123.
- **La hora sale corrida:** revisa `ZONA_HORARIA`: −5 para Perú, sin horario de verano.

## Para practicar

- **El reloj del equipo:** cuando `isSynced()` pase a verdadero, ajusta también el RTC del JWPLC (ejemplo `02.NTP_Ajustar_RTC` de la librería), para que la hora siga correcta aunque se vaya la red.

## Resumen

- `JWPLC_NTP` trae la hora exacta de internet y corrige la zona horaria.
- `isSynced()` dice si ya hay hora; sin ella, el programa no bloquea por horario.
- Un horario que cruza la medianoche se escribe con «o»: `h >= 18 || h < 6`.

En la siguiente lección, [Un nombre en la red](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/60-un-nombre-en-la-red/), seguimos conectando el pozo.
