[Arquitectura 05] Celda de paletizado con robot KUKA KR 60-3
  El JWPLC Basic dirige un robot industrial KUKA KR 60-3 (controlador KR C4) por Ethernet con KUKAVARPROXY
  (TCP 7000 en 192.168.250.30). El robot guarda sus trayectorias (programa JW_CELDA); el JWPLC elige qué
  hacer y cuándo: JW_PROG + JW_START, y lee JW_OCUPADO, JW_FIN y JW_FALLA. Medidas, rangos y velocidades
  de los ejes según la ficha del KR 60-3 (alcance 2033 mm).
  Línea como en planta: cargador por gravedad con empujador neumático Y1 (B3/B4 reed de adentro y
  afuera), fotocelda B1 en la entrada, cinta con física hasta un tope y fotocelda B2 en la toma.
  Recorrido: Ejecutar → «Robot en línea» (H1) → S1 Marcha: Y1 empuja una caja a la cinta (entrada libre,
  máx. 3 en la cinta), la cinta para cuando B2 ve una contra el tope y el robot la levanta de la cinta
  tomándola a lo ancho (las mordazas bajan por sus costados y no tocan el tope) y la paletiza (2×3×2).
  Con el pallet lleno (12 cajas) el robot queda en reposo y pide «Cambiar pallet» (JW_FALLA 2): «Pallet»
  en el frente del KR C4 y S1 sigue → SA1 a 1 (punto a punto): S1 recorre un cuadrado; ▲▼◀▶ mueven el
  robot 100 mm, OK abre/cierra la pinza, ESC a reposo. En la Planta 3D, el frente del KR C4 flota a la
  derecha (estado y botones) y un clic en la puerta del tablero la cierra girando.
  Fallas para mostrar: pallet lleno (arriba) · paro de emergencia del smartPAD (R1) · cable de red
  suelto en R1 (H2 parpadea, la cinta se detiene) · B2 o B4 dañados (Fallas): la cinta no para en la
  toma o el empujador queda afuera. La detección de colisión del KR C4 vigila el tope (zona «Obstáculos»
  de R1); en el ciclo normal no se activa, y si se activara (JW_FALLA 7), al acusar el robot sube y
  vuelve a reposo.
  En el robot real: docs/robot/KRL (KUKAVARPROXY, variables JW_* en $config.dat y JW_CELDA.src).
