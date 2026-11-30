<!-- Copia de la wiki (wiki/curso-jwplc-basic/unidad-10/60-un-nombre-en-la-red.mdx). Se edita en la wiki y se trae con: node scripts/importar-wiki-curso.mjs -->

# Lección 60: Un nombre en la red: pozo1.local

**Nivel:** intermedio · **Tiempo:** unos 25 minutos · **Necesitas:** la lección [49](https://jw-control.com/wiki/curso-jwplc-basic/unidad-8/49-el-panel-web/) y la [58](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/58-cable-o-wifi/)

El panel web de la lección 49 se abría con la IP del JWPLC. Con DHCP, el router puede darle otra IP mañana y el marcador del celular deja de funcionar. La solución es darle al equipo un **nombre**.

## mDNS: nombres sin servidor

**mDNS** es lo que usan las impresoras y los televisores para aparecer solos en la red. El JWPLC responde cuando alguien pregunta por `pozo1.local` y contesta con su IP actual. No hace falta configurar nada en el router.

| Sin mDNS | Con mDNS |
|---|---|
| `http://192.168.1.50/` (cambia si el router reasigna) | `http://pozo1.local` (siempre el mismo) |
| Hay que mirar la IP en el Monitor Serie | Basta saber el nombre |

> [!WARNING] Un nombre por equipo
> Si hay dos JWPLC en la misma red, cada uno necesita un nombre distinto: `pozo1`, `pozo2`… Usa solo letras minúsculas, números y guiones.

## Lo que necesitas

- El JWPLC Basic en la red (lección 58).
- El selector S1 y el contactor KM1 de la bomba.
- Un celular o una PC en la misma red.

## Conexiones

1. **`I0.0`**: selector S1 de la bomba.
2. **`Q0.0`**: contactor KM1.
3. Cable de red al router.

## El programa

> [!NOTE] El ejemplo
> El mismo programa viene en la librería JWPLC_Aprende de JWPLC Sim: Curso_JWPLC_Basic → 10.Conectividad_e_IoT → 60.Un_nombre_en_la_red. Necesita el package 2.1.0-alpha.19 o posterior, que trae JWPLC_MDNS y JWPLC_Web.

<!-- programa -->

> [!TIP] Pruébalo en JWPLC Sim
> Si aún no tienes la placa, corre este programa en [JWPLC Sim](https://jw-control.com/herramientas/jwplc-sim/), el simulador gratuito del JWPLC Basic: en **Aprender**, Unidad 10, lección 60.

## Cómo funciona el programa

### Ponerle nombre

```cpp
JWPLC_MDNS.begin(NOMBRE);
```

Desde ahí el equipo responde a `pozo1.local`. Se llama después de arrancar la red y el panel.

### El panel, como en la lección 49

```cpp
JWPLC_Web.publish("arranques", arranques).label("Arranques");
```

El panel no cambia: lo único nuevo es la forma de llegar a él.

### La dirección por nombre

```cpp
Serial.println(JWPLC_MDNS.hostname());
```

`hostname()` devuelve `pozo1.local`, listo para escribir en el navegador.

## Súbelo y pruébalo

1. Sube el programa y abre el Monitor Serie a 115200.
2. En el navegador de la PC o del celular escribe `http://pozo1.local`.
3. Entra con el código de primer ingreso y mueve S1: «Bomba en marcha» y «Arranques» cambian en vivo.

```text
Lección 60: el pozo con nombre
[JWPLC_Web] Primer ingreso: abrir el panel y escribir el codigo 534141
Panel web: http://pozo1.local
(también por IP: http://192.168.1.50/)
```

## Si algo no funciona

- **`pozo1.local` no abre en Android:** algunas versiones viejas de Android no entienden `.local`; usa la IP o un navegador actualizado.
- **Abre otro equipo:** dos JWPLC tienen el mismo nombre en la red: cambia `NOMBRE` en uno.

## Para practicar

- **Dos pozos:** si tienes dos equipos (o el Sim y la placa), dale a cada uno su nombre y su título de panel, y abre los dos a la vez desde el celular.

## Resumen

- `JWPLC_MDNS.begin("pozo1")` hace que el equipo responda a `pozo1.local`.
- El panel se abre por nombre aunque el router cambie la IP.
- Cada equipo de la misma red necesita un nombre distinto.

En la siguiente lección, [MQTT](https://jw-control.com/wiki/curso-jwplc-basic/unidad-10/61-mqtt-la-bomba-en-la-planta/), seguimos conectando el pozo.
