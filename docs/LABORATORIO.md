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
- Módulos PLC de mesa: un banco puede no traer PLC propio
  (`plcModules` en su entrada del catálogo). El PLC es entonces un módulo
  aparte (`JwsimLab.PLC_MODULES`): un maletín inclinado que se apoya en la
  mesa, con el PLC parado atrás en su riel y sus entradas, salidas y 24 V a
  bornes banana en la cara inclinada. Se elige con
  `plant3d.lab.plc` (`"jwplc-basic"` o `"ninguno"`; sin el campo, el de
  fábrica del banco) y, en la Planta 3D, con el selector «Módulo PLC»
  (abajo a la izquierda). Al cambiarlo se quitan los cables del PLC anterior
  (los de fábrica y los banana) y se ponen los de fábrica del nuevo; el
  JWPLC sigue en el esquema (es la placa del proyecto), sin cables. Otro PLC
  se agrega como otra entrada de `PLC_MODULES` (equipos, cables de fábrica,
  medidas del maletín y bornes en coordenadas de la cara: `u`, `v`).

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
| Bajo cada cilindro | Dos filas iguales de bornes A+, A-, a0, a1, en paralelo por dentro |
| Centro | Relés K1-K4 en matriz 2×2: arriba NO NC NO NC, abajo los comunes (11, 21), a la derecha la bobina A1-A2; palancas y bobina dibujadas |
| Derecha | Botonera vertical (emergencia, paro NC, pulsador con enclavamiento, marcha NA) con un par de bornes por pulsador; piloto H1; bornes 24 VDC |
| Mesa | Módulo PLC JWPLC Basic (maletín con entradas, salidas y 24 V a bornes banana) o ninguno (lógica con los relés) |
| Al lado | Compresor CP1 y unidad de mantenimiento FR1 |

De fábrica: alimentación como el tablero de mando; retorno de cada bobina
(A+2, A-2) a 0 V y común de cada final (13) a +24 V. Con 4 cilindros se usan
las 8 salidas y las 8 entradas del JWPLC Basic: el programa de ejemplo
arranca con OK y se detiene con ESC (teclas de la placa); la botonera queda
cableable si se usan menos cilindros. En 3D, la placa de cilindros es la del
banco neumático (`buildCylinder` con `lab`: sin patas), montada en el frente
del tablero; sus cables a los equipos de la placa van por dentro.

## Módulo de presión constante (v1, rama `feature/alpha20-revisiones-modulos-presionK`)

Foto de un módulo de presión constante de Autotec con el JWPLC Basic en
lugar del LOGO! 8. Proyecto `03-presion-constante`, generado con
`node scripts/laboratorio/presion-constante.mjs` (equipos y cables de fábrica
del catálogo más los cables banana del ejemplo, ya tendidos).

| Zona | Equipos |
|---|---|
| Riel de arriba | L1 red 230 VAC, ID1 diferencial 30 mA, Q1 C6 (mando y fuente), Q2/Q3 C10 (variadores), PS1 24 VDC, JWPLC Basic, relés de interfaz K1-K4 |
| Riel del medio | VF1, KM1, KM2, potenciómetro RP1, VF2 (como en la foto); con banana también la barra de tierra XE1 |
| Borneras (con terminales) | Arriba +24 V, 0 V, entradas I0 y relés; abajo salidas Q0, RA-RC de VF1/VF2 y 13-14 de KM1/KM2; pilotos y botonera al lado de su caja |
| Caja izquierda | Pilotos H1 ámbar (automático), H2 verde/H3 rojo (B1), H4 verde/H5 rojo (B2), H6 rojo (alarma) |
| Caja derecha | SA1 selector M-0-A, SB1 MARCHA (NA), SB2 PARO (NC) |
| Bornes banana | Barras de +24 V y 0 V, entradas y salidas del PLC, bobinas de K1-K4, contacto de K3/K4, RA-RC de cada variador, 13-14 de cada contactor, pares de pilotos y mandos |
| Al lado | Bombas M1, M2, transmisor PT1 (RS-485, dir. 3) y la red RED1 (sin edificio) |

De fábrica: red → ID1 → Q1/Q2/Q3; Q2 → KM1 → VF1 → M1 (igual VF2); bobinas
de KM1/KM2 a 230 VAC por el contacto 11-14 de K1/K2; bus RS-485 JWPLC → VF1
(dir. 1) → VF2 (dir. 2) → PT1; RP1 en 10V-AVI-ACM de VF1; PE de fuente,
variadores y motores a XE1.

El JWPLC Basic no tiene entrada analógica: la presión llega por RS-485 (PT1)
y la frecuencia se manda por RS-485 (Pr.02.00 = 3). En manual el PLC
escribe Pr.02.00 = 1 en VF1 (frecuencia del potenciómetro) y le pasa a VF2
la frecuencia que lee de VF1 (2102H): un potenciómetro en AVI de dos
variadores a la vez no lo resuelve el simulador (VF2 queda en 0 Hz). El
programa es C++ (Modbus RTU y PI, como la arquitectura 01), no Ladder.

En 3D: `board.place` del catálogo fija el lugar de cada equipo (esquina
inferior izquierda); en un laboratorio la red de agua (`building-water`) no
dibuja el edificio y sus bombas van como equipos de campo junto al banco.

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
8. [x] Banco electroneumático con o sin PLC: el PLC como módulo de mesa
   intercambiable y relés en el banco.
9. [ ] Bastidor modular.
10. [x] Módulo de presión constante (`03-presion-constante`).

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
- 2026-12-04: pedido del jefe: el banco electroneumático con las dos
  opciones, con el JWPLC y sin él, y el PLC como módulo que se pone en la
  mesa (como en la foto 2), para sumar otros PLC con el mismo banco. El
  banco pierde el PLC del riel y sus bornes y gana cuatro relés auxiliares
  (K1-K4) con sus bornes; el JWPLC va en un maletín sobre la mesa. Los
  cables banana se tienden entre planos distintos (tablero y cara inclinada)
  y pasan por encima del maletín. Verificado en la app: cable por clic de
  A+ (tablero) a Q0.0 (maletín); «Sin PLC» quita el maletín, sus bornes y
  sus cables; con relés (SB1 → K1, K1 → A+, a1 → A-) el cilindro A sale y
  vuelve; de vuelta al JWPLC la secuencia Ladder A+ B+ C+ C- B- A- completa
  y el paro retrae. El tablero de mando sigue con su PLC propio (es un
  entrenador de PLC).
- 2026-12-04 (2): pedidos del jefe sobre el banco electroneumático. Tablero
  más bajo (1,25 m; las letras pegadas a los cilindros). Cilindros montados
  directo en el tablero, sin placa ranurada propia, y fijos: en «Armar» ya no
  se eligen ni se mueven (una placa «LAB» guardada antes se ignora). Relés en
  matriz 2×2 con NO/NC, comunes y bobina. Botonera vertical en su caja con un
  equipo nuevo, `jwsim/pushbutton-latch` (pulsador con enclavamiento: cada
  pulsación cambia su estado y lo guarda). Bornes de cada cilindro en dos
  filas en paralelo: el cable guarda en qué fila va cada punta
  (`wiring[].lab`). Editor de bornes en la Planta 3D («Editar bornes»):
  arrastrar mueve un borne en su plano (paso 5 mm), el panel cambia su
  rótulo y su X/Y, restablece y copia la disposición; se guarda en
  `plant3d.lab.jacks`. Verificado en la app: cable por clic a la fila 2
  (`lab: [2, 1]`), enclavamiento (H1 apagado, encendido tras una pulsación,
  apagado tras otra), Armar solo lista tablero, CP1 y FR1, editor (mover y
  renombrar K1 14), secuencia Ladder completa. E2E banco-3d, 3d-armar,
  arquitecturas e iec PASS.
- 2026-12-04 (3): barras de 24 VDC (una fila de 12 bornes +24 V y otra de
  12 de 0 V bajo los relés, unidas por dentro, como el bastidor de la foto);
  el cable guarda en qué borne de la barra va (`lab`). La cara del maletín
  del PLC parpadeaba entre blanco y negro con rayas al girar la vista: estaba
  en el mismo plano que el cuerpo; ahora va 3 mm por encima. Letras de los
  cilindros más abajo (tablero de 1,20 m). En la botonera, entre los bornes
  de cada pulsador, el símbolo de su contacto (NA abierto, NC cerrado, con el
  accionamiento) y la leyenda «ES · NC», «SB3 · NO enclav.», etc.
- 2026-12-04 (4): Ctrl+Z deshace y Ctrl+Y (o Ctrl+Mayús+Z) rehace en la
  Planta 3D, con el mismo historial del esquema (50 pasos): cables banana,
  bornes movidos o renombrados en el editor, cambio de módulo PLC y lo
  armado. La cámara no se mueve. Con el foco en un campo de texto el atajo
  sigue siendo el del campo; durante la simulación avisa que hay que
  detenerla. `JwsimScene.canUndo()`/`canRedo()` nuevos. El ayudante de
  pruebas `Jwsim3D.camera()` ahora marca la cámara como movida por el
  usuario (antes un cambio de tamaño la reencuadraba en las pruebas).
  Verificado: 2 cables → Ctrl+Z 1 → 0 → Ctrl+Y 1 → Ctrl+Mayús+Z 2; módulo
  y borne movido se deshacen. E2E banco-3d y 3d-armar PASS.
- 2026-12-04 (5): cilindros, válvulas y letras 2 cm más arriba; filas de
  bornes de cada cilindro a 0,79 y 0,74 m (antes 0,74 y 0,68, 5 cm entre
  filas): la caja de la botonera ya no tapa la fila de D. Sin las placas
  Y1…Y4 bajo las válvulas: basta «Cilindro A…D» y la letra.
- 2026-12-04 (6): al elegir un borne (cable en curso o editor) se iluminan
  más tenues los unidos por dentro: el mismo punto en otra fila o barra y lo
  cableado de fábrica (barra +24 V ↔ +24V del módulo PLC, 0 V ↔ M0/M1).
  Equipo nuevo `jwsim/relay-4` (relé de 4 contactos conmutados, 11-12-14 a
  41-42-44); K1-K4 del banco lo usan y un proyecto guardado con
  `jwsim/relay` se actualiza al abrirlo. Tablero de 1,28 m: cilindros 8 cm
  más arriba (bornes a 0,87 y 0,82 m), relés de 0,375 m de ancho, botonera
  corrida a la derecha (caja en x 1,895) y el piloto H1 debajo de ella con
  X1/X2 al costado. Verificado: relé de 4 contactos (31-34 y 41-42),
  secuencia Ladder y paro, resaltado de la barra +24 V. E2E banco-3d y
  3d-armar PASS; el proyecto 02 valida.
- 2026-12-04 (rama `feature/alpha20-revisiones-modulos-presionK`): módulo
  de presión constante (foto de Autotec, JWPLC en lugar del LOGO! 8). Kit
  `presion-constante` en `lab-kits.js`, proyecto `03-presion-constante` con
  su sketch y dos pruebas (`jwsim-cli test` PASS: automático a 4,0 bar con
  apoyo, manual a 42 Hz con el potenciómetro al 70 %, selector a 0 abre los
  contactores; STOP en VF1 → E1M y B2 líder). E2E nuevo `e2e-lab-presion`
  (abre en 3D, automático, manual, pestañas sin errores) PASS.
- 2026-12-04 (presión constante, 2): cableado con terminales (pedido del
  jefe). `plant3d.lab.cableado` = «banana» o «terminales» en los módulos que
  lo admiten (`cableado` en su entrada de `lab-kits.js`; hoy solo
  presión constante). Con terminales no hay bornes banana y los mismos
  cables van por canaleta con su terminal, como en el tablero real; el
  selector «Cableado» de la Planta 3D cambia de uno a otro sin tocar los
  cables (`JwsimScene.setLabCableado`, con deshacer). El proyecto 03 abre
  con terminales. E2E `e2e-lab-presion` (CABLEADO: 0 → 72 bornes, 89 → 89
  cables) PASS.
- 2026-12-04 (presión constante, 3): borneras de paso (pedido del jefe).
  Cada modo trae sus equipos y cables (`modes` en la entrada del catálogo):
  con terminales, X1A-X1F (mando de la puerta: +24 V con puente a los
  mandos, retorno de cada mando a su entrada, pilotos y su 0 V en azules con
  puente), X2A-X2C (U V W de cada bomba y PE en verde-amarillo) y X3A
  (transmisor PT1: + − A B), y el mando interno de fábrica (salidas a K1/K2,
  RA-RC de los variadores, 13-14 de los contactores). Con banana, bombas y
  PT1 directos y el mando lo cablea el alumno. `setLabCableado` quita los
  equipos y cables del modo anterior (y los banana al pasar a terminales) y
  pone los del nuevo. El motor de escena (`scene/scene.mjs`) ahora une los
  bornes de paso en las conexiones (bus RS-485, sondas) y en la tierra: antes
  un transmisor o un PE por una bornera quedaba sin conexión. Pruebas:
  `scene/tests` 228 PASS, arquitecturas 01 y 04 PASS, las dos del módulo y
  `e2e-lab-presion` PASS.
- 2026-12-04 (presión constante, 4): con terminales, disposición como la
  foto (pedido del jefe: «el riel no lo tapan»). Cada modo puede traer su
  `place`: bajo los termomagnéticos el riel de X1 (puerta) y X3
  (transmisor) pegado a ellos, canaleta, riel de X2 (bombas), canaleta y
  abajo variadores y contactores. Las canaletas quedan entre rieles y ya no
  tapan rieles ni borneras.
- 2026-12-04 (presión constante, 5): el orden anterior cruzaba cables (el
  JWPLC bajaba hasta el riel de X1 sin canaleta en medio y los cables de los
  termomagnéticos pasaban por encima de las borneras). Ahora, con
  terminales: arriba protecciones, fuente, JWPLC y relés; canaleta;
  variadores, contactores y potenciómetro; canaleta; una sola tira de
  borneras (X1 mando, X3 transmisor, X2 bombas) con la barra de tierra;
  canaleta. En un laboratorio con dos canaletas o más, una vertical a cada
  lado las une. Cada cable va a la canaleta de al lado sin cruzar otro riel.
  `Jwsim3D.board()` (para pruebas) da rieles y canaletas; `e2e-lab-presion`
  suma TABLERO_ORDENADO (una canaleta entre cada par de rieles, ninguna los
  tapa).
- 2026-12-04 (presión constante, 6): «Con terminales» ahora es para que el
  alumno cablee (pedido del jefe, con dibujo: borneras accesibles junto al
  equipo, conectadas con terminal y no con banana). Se quitaron las
  borneras de paso X1-X3 y el mando de fábrica. Cada borne banana pasa a ser
  una borna de tornillo junto a su equipo (`modes.terminales.jacks`, mismas
  claves que los bornes banana): arriba +24 V/0 V (con puente), entradas
  I0 y relés K1-K4; abajo salidas Q0 (C común, Q contacto), RA-RC de los
  variadores y 13-14 de los contactores; pilotos y botonera en una bornera
  vertical al lado de su caja. El tornillo de fábrica va por la canaleta al
  equipo; el del alumno lleva el cable con terminal de horquilla
  (`forkCord`, hasta dos por tornillo). Las canaletas las fija el módulo
  (`board.ducts`, y en la placa) y empiezan después de las borneras de los
  pilotos. Banana ↔ terminales conserva los cables del alumno. El editor de
  bornes no mueve borneras.
