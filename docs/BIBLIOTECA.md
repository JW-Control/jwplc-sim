# Biblioteca de piezas JW Panel en el tablero 3D

El tablero 3D puede armarse con las piezas de la biblioteca **JW Panel**
(formato `jwpanel-pieza/2`): cada pieza es una ficha `.json` con sus medidas,
bornes y montaje, y un modelo `.glb` propio de JW Control. La biblioteca **no
viene con el Sim**: es una carpeta aparte.

## Dónde se busca

1. La carpeta de la variable de entorno `JWSIM_BIBLIOTECA`.
2. La carpeta `biblioteca` dentro de `JWSIM_HOME`.

La carpeta debe tener `indice.json` (`jwpanel-indice/2`), `piezas/` y
`modelos/`. Sin ella todo se dibuja con los modelos genéricos de siempre.

En Windows, para probar:

```
set JWSIM_BIBLIOTECA=C:\ruta\a\jw-panel-library
node scripts/app.mjs
```

## Qué se usa de la ficha

Solo en el **gabinete mural** (medida comercial elegida en «Armar el tablero»):

| Equipo de la escena | Ficha (campo `tipo`) | Qué se toma |
| --- | --- | --- |
| Termomagnético de 2 polos, red 230 VAC | `breaker` | modelo, medidas, bornes, palanca |
| Diferencial | `rcd` | modelo, medidas, bornes |
| Guardamotor | `mpcb` | modelo, medidas, bornes |
| Contactor (sin térmico acoplado) | `contactor` | modelo, medidas, bornes |
| Fuente de 24 VDC modelo MDR-20 | `power-24vdc` | modelo, medidas, bornes |
| Temporizador cíclico | `timer` | bornes (el cuerpo, con sus perillas, es el del Sim) |
| Riel DIN | `din-rail` | modelo por tramos y plano de apoyo de los aparatos |
| Canaleta de 40 × 40 | `duct` | modelo por tramos |

- Se elige la ficha de la misma clase y del mismo cuerpo (polos, modelo). Si
  el calibre no coincide se usa otra de la misma serie, que mide lo mismo.
- El parámetro `pieza` de un equipo (id de la ficha) la fija a mano.
- Cada cable sale del borne de la ficha. Los bornes que la ficha no tiene se
  ubican como en el modelo genérico.
- Las piezas sin parte móvil llevan un **testigo de simulación** en el frente
  (cerrado, abierto, disparado). No es parte de la pieza real.
- Lo que no tiene ficha sigue con su modelo genérico.

Código: `app/lib/biblioteca.mjs` (lectura de la carpeta),
`app/renderer/biblioteca-piezas.mjs` (elección de ficha y bornes) y
`libModel` en `app/renderer/scene3d.js`.

Pruebas: `node --test app/tests/biblioteca.test.mjs` y, con la biblioteca en
`JWSIM_BIBLIOTECA`, `node app/tests/e2e-3d-biblioteca.mjs`.
