# Laboratorio virtual (alpha.20 · rama `feature/alpha20-revisiones-modulos`)

Módulos didácticos **prearmados**, como los bancos de un laboratorio: los
equipos ya están montados y con la alimentación cableada; el alumno cablea
el resto con **cables banana**, directamente en la Planta 3D. El esquema
eléctrico es la misma lista de cables y abre en **Normalizado (IEC)**, que se
lee bien aunque los cables se hayan tendido en 3D.

## Decisiones (2026-12-02)

- Dónde aparece: menú propio **Laboratorio** (inicio, como Arquitecturas)
  para abrir bancos completos, y grupo **Laboratorio** en la paleta «Agregar»
  del esquema para poner el módulo en el proyecto abierto.
- Primer módulo: **Tablero de mando** (foto 1 del pedido). Los otros (banco
  electroneumático A-B-C-D, bastidor modular) quedan para después.
- El cableado se hace en 3D y también se puede editar en el esquema.
- Marca genérica JW Control: los módulos no imitan equipos de otras marcas.

## Modelo

- Un proyecto es de laboratorio cuando su escena lleva
  `plant3d.lab = { "kind": "tablero-mando" }`.
- El catálogo de módulos está en `app/renderer/lab-kits.js`
  (`window.JwsimLab`): equipos con su id, cables de fábrica, medidas del
  tablero, lugar de cada equipo y bornes banana (`end` = borne del equipo,
  p. ej. `SB1.13`, `plc.I0_0`, `PS1.+V1`).
- Un cable entre dos bornes banana se dibuja como cable banana (colgando por
  delante del tablero); cualquier otro (los de fábrica) va por detrás, como
  en el tablero normal.

## Tablero de mando (v1)

| Zona | Equipos |
|---|---|
| Riel (arriba a la izquierda) | L1 red 230 VAC, Q1 termomagnético 2P, PS1 fuente 24 VDC, PLC JWPLC Basic |
| Mandos (derecha) | SB1/SB2 marcha (NA), SB3/SB4 paro (NC), SA1 selector MAN-0-AUT, ES parada de emergencia |
| Pilotos | H1-H8 24 VDC, uno por salida (rótulo en dos líneas: «H1» y «Piloto 1») |
| Bornes banana (abajo a la izquierda) | 24 VDC (+V1, +V2, −V1, −V2), entradas I0.0-I0.7, salidas Q0.0-Q0.7 (dos bornes por relé), bornes de cada mando y de cada piloto |

De fábrica: L1 → Q1 → PS1 y PS1 → PLC (24VDC, M0 y común de entradas M1).

El potenciómetro 0-10 V de la foto no va en la v1: el JWPLC Basic no tiene
entrada analógica.

## Banco electroneumático A-B-C-D (v1)

| Zona | Equipos |
|---|---|
| Placa ranurada (arriba) | Cilindros de doble efecto A, B, C, D (Y1-Y4, 5/2 biestables, escala 0,5) con su válvula, mangueras y finales de carrera a0/a1 (A0…D1) |
| Bajo cada cilindro | Bornes banana A+ y A- (bobinas, verdes) y a0, a1 (finales, negros) |
| Abajo | Riel (red, termomagnético, fuente, PLC), bornes 24 VDC, entradas y salidas del PLC, botonera (emergencia, marcha, paro, piloto) |
| Al lado | Compresor CP1 y unidad de mantenimiento FR1 |

De fábrica: alimentación como el tablero de mando; retorno de cada bobina
(A+2, A-2) a 0 V y común de cada final (13) a +24 V. Con 4 cilindros se usan
las 8 salidas y las 8 entradas del JWPLC Basic: el programa de ejemplo
arranca con OK y se detiene con ESC (teclas de la placa); la botonera queda
cableable si se usan menos cilindros. En 3D, la placa de cilindros es la del
banco neumático (`buildCylinder` con `lab`: sin patas), montada en el frente
del tablero; sus cables a los equipos de la placa van por dentro.

## Pasos

1. [x] Catálogo del módulo (`lab-kits.js`).
2. [x] Escena: `plant3d.lab` se guarda; API para cablear y quitar cables;
   grupo «Laboratorio» en la paleta (pone el módulo en el proyecto).
3. [x] Planta 3D: el tablero se arma con el catálogo (banco sobre mesa),
   bornes banana con rótulo, cables banana; clic en un borne y en otro crea
   el cable, clic en un cable lo elige y Supr lo quita.
4. [x] Al abrir un proyecto de laboratorio el esquema va a IEC.
5. [x] Menú Laboratorio (inicio) con `JWPLC_Aprende/extras/laboratorio/`.
6. [x] Proyecto `01-tablero-mando` con su programa de prueba de E/S (Ladder).
7. [x] Banco electroneumático A-B-C-D (`02-electroneumatico`).
8. [ ] Bastidor modular.

## Bitácora

- 2026-12-02: rama creada desde `feature/alpha20-revisiones-conjunto`
  (0ce018e, bloques de planta). Tablero de mando v1 (52 bornes banana).
  Verificado en la app: el banco abre en la Planta 3D; cinco cables
  tendidos con clics (24 V → SB1 → I0.0, Q0.0 → H1 → 0 V) quedan en el
  esquema, que abre en IEC; al simular, SB1 enciende H1; quitar un cable lo
  saca del banco; desde la paleta, el módulo se pone en un proyecto vacío
  (14 equipos, 7 cables de fábrica). Sin errores de página.
  E2E: `e2e-arquitecturas` y `e2e-banco-3d` PASS. `e2e-3d-tablero` falla
  solo en DIBUJO_BOMBEO (528 llamadas de dibujo, pide < 300), igual en
  463d128: no es de esta rama.
- Detalle: al tender un cable banana el banco se rearma (la firma de la
  vista 3D incluye los cables solo en proyectos de laboratorio).
- Pruebas del usuario (2026-12-02): al tender cada cable la cámara ya no se
  reencuadra (el banco se rearma conservando la vista); rótulos más grandes
  (el nombre del equipo una vez sobre su par de bornes, el número en cada
  borne, mismo tamaño de letra en todos); del PLC y de la fuente salen sus
  cables de fábrica a la canaleta; el botón «Presentación» de la Planta 3D
  se arrastra a otro lugar y lo recuerda (doble clic: vuelve arriba al
  centro).
- El PLC sobresalía por arriba del tablero y los cables de sus bornes de
  arriba bajaban cruzando su frente: el tablero pasa a 1,20 m de alto y
  lleva canaleta sobre el riel; los cables de arriba (alimentación y
  entradas) suben a ella y los de abajo (salidas) bajan, sin cruzarse.
- Pedidos del jefe (2026-12-02):
  1. Zona de clic de cada borne banana: todo su contorno (radio 15,5 mm,
     corta para no tapar al vecino mirando en ángulo); una clavija enchufada
     también cuenta como su borne.
  2. El IEC sí dibuja los cables del laboratorio, pero abría en la hoja 1
     (230 VAC): ahora abre en la hoja del último cable tendido en 3D que ya
     cierra un circuito.
  3. Clavijas apilables: el segundo cable en un borne se enchufa atrás del
     primero, en el mismo eje (no se superponen).
  4. Ocho pilotos (H1-H8), uno por salida.
  5. Cables de fábrica del riel: curva suave del borne a la canaleta (antes
     se veían codos sobre la canaleta).
  6. El borne o el cable elegidos no se sueltan al hacer clic en el tablero
     para girar o acercar la vista (Esc u otro clic en el mismo los suelta).
- Resalte del borne bajo el mouse (2026-12-02): aro naranja al pasar el
  mouse (como los equipos), celeste en el elegido. El borne se busca por el
  punto del frente del tablero bajo el puntero y el más cercano dentro de su
  contorno (13,5 mm): en el medio entre dos bornes no se elige ninguno, así
  ya no se reconoce al vecino antes de tocarlo.
- Cables banana largos (2026-12-02): parecían cortados porque su punto más
  bajo atravesaba la mesa y la curva hacía una «V» cerrada. Ahora cuelgan
  en U suave (curva muestreada, más tramos), y lo que llega a la mesa queda
  apoyado sobre ella, hacia adelante.
- IEC con el cableado en 3D (2026-12-02), prueba paso a paso con clics
  reales: SB1 → I0.0, Q0.0 → H1, SB3 (NC) apilado en +V1 → I0.1, Q0.1 → H2
  con puentes apilados en Q0.0 y H1.X2, SA1 → I0.2, quitar SB1.14-I0.0 y
  en marcha (tramos con tensión). Todas las hojas siguen a los cables y
  abren en la del último. Fallo encontrado y corregido: un cable banana
  colgando delante de un borne tapaba el clic (se elegía el cable y no se
  creaba el nuevo); ahora sobre el contorno de un borne gana el borne.
- Banco electroneumático (2026-12-02): verificado en la app. Con el
  cableado completo (un cable tendido con clics, el resto por la API), OK
  hace A+ B+ B- A- C+ D+ D- C- (monitor serie y posición de los cilindros);
  el IEC muestra A0…D1 en Entradas y Y1…Y4 en Mando y salidas. Nuevo color
  de cable «verde» (bornes de bobinas; no es el verde-amarillo de tierra).
  E2E: `e2e-neumatica` y `e2e-3d-armar` PASS.
- Cables y programa de prueba (2026-12-02):
  - Cables banana con holgura justa (cae 3 cm + 20 % de la distancia, hasta
    45 cm) y por delante de lo que sobresale del tablero: equipos del riel,
    canaletas, mandos y la placa de cilindros (se separan de a poco antes de
    llegar). Vale para los dos bancos.
  - `secuencia_abcd.ino`: seis secuencias (UP/DOWN elige, OK arranca, RIGHT
    ciclo continuo, ESC detiene y lleva todo adentro), retorno a reposo al
    encender y vigilancia de 3 s por paso con el final que falta.
    Verificado en la app: secuencias 4, 5 y 6 completas; sin el cable de b1
    se detiene en B+ con «Falla: falta b1».
- Programas en Ladder (2026-12-02, pedido del usuario: «que no sea Arduino
  o C, que sea Ladder»): cada banco trae `programa/LD` (proyecto del OpenPLC
  Editor) generado por `node scripts/laboratorio/programas.mjs` con el
  generador de la ruta IEC (`scripts/iec/proyecto.mjs`); se quitaron los
  sketches. Tablero de mando: Q0.k = I0.k (8 peldaños). Banco
  electroneumático: A+ B+ C+ C- B- A- por etapas (24 peldaños) con A, B, C y
  la botonera (SB1 marcha en I0.6, SB2 paro NC en I0.7, H1 en Q0.6): en
  OpenPLC el JWPLC Basic tiene solo %IX0.0-0.7 y %QX0.0-0.7 (las teclas del
  frente no tienen dirección), así que el cilindro D queda libre.
  Verificado en la app: compila con la cadena OpenPLC; SB1 enciende H1 en el
  tablero; en el neumático marcha hace el ciclo con el piloto encendido y
  paro a mitad retrae los tres cilindros.
