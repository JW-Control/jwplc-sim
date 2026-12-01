[Arquitectura 05] Celda de paletizado con robot KUKA KR 60-3
  El JWPLC Basic dirige un robot industrial KUKA KR 60-3 (controlador KR C4) por Ethernet con KUKAVARPROXY
  (TCP 7000 en 192.168.250.30). El robot guarda sus trayectorias (programa JW_CELDA); el JWPLC elige qué
  hacer y cuándo: JW_PROG + JW_START, y lee JW_OCUPADO, JW_FIN y JW_FALLA. Medidas, rangos y velocidades
  de los ejes según la ficha del KR 60-3 (alcance 2033 mm).
  Línea como en planta: cargador por gravedad con empujador neumático Y1 (B3/B4 reed de adentro y
  afuera), fotocelda B1 en la entrada, cinta con física hasta un tope y fotocelda B2 en la toma.
  Recorrido: Ejecutar → «Robot en línea» (H1) → S1 Marcha: Y1 empuja una caja a la cinta (entrada libre,
  máx. 3 en la cinta), la cinta para cuando B2 ve una contra el tope y el robot la levanta de la cinta y
  la paletiza (2 × 3 × 2) en dos pallets: lleno el primero, sigue en el segundo sin parar → SA1 a 1
  (punto a punto): S1 recorre un cuadrado; ▲▼◀▶ mueven el robot 100 mm, OK abre/cierra la pinza, ESC a
  reposo. En la Planta 3D, el frente del KR C4 flota a la derecha (estado y botones) y un clic en la
  puerta del tablero la cierra girando.
  Fallas para mostrar: los dos pallets llenos (JW_FALLA 2, el robot espera en reposo: «Cambiar pallet»
  en R1 y S1 acusa) · paro de emergencia del smartPAD (R1) · cable de red suelto en R1 (H2 parpadea, la
  cinta se detiene) · B2 o B4 dañados (Fallas): la cinta no para en la toma o el empujador queda afuera
  · colisión: «Giro de la pinza» de R1 en 0° y la mordaza baja sobre el tope (zona «Obstáculos»): el
  robot frena, el tope se ve en rojo y queda en JW_FALLA 7 hasta «Acusar» en el KR C4 (o S1): al acusar
  sube, vuelve a reposo y la celda sigue.
  En el robot real: docs/robot/KRL (KUKAVARPROXY, variables JW_* en $config.dat y JW_CELDA.src).
