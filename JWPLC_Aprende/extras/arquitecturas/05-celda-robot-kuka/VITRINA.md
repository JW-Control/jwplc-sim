[Arquitectura 05] Celda de paletizado con robot KUKA KR 60-3
  El JWPLC Basic dirige un robot industrial KUKA KR 60-3 (controlador KR C4) por Ethernet con KUKAVARPROXY
  (TCP 7000 en 192.168.250.30). El robot guarda sus trayectorias (programa JW_CELDA); el JWPLC elige qué
  hacer y cuándo: JW_PROG + JW_START, y lee JW_OCUPADO, JW_FIN y JW_FALLA. Medidas, rangos y velocidades
  de los ejes según la ficha del KR 60-3 (alcance 2033 mm).
  Recorrido: Ejecutar → «Robot en línea» (H1) → S1 Marcha: la cinta trae cajas, para con una en la toma y
  el robot la paletiza (2 × 3 × 2) → SA1 a 1 (punto a punto): S1 recorre un cuadrado; ▲▼◀▶ mueven el
  robot 100 mm, OK abre/cierra la pinza, ESC a reposo.
  Fallas para mostrar: pallet lleno (JW_FALLA 2: «Cambiar pallet» en R1 y S1 acusa) · paro de emergencia
  del smartPAD (R1) · cable de red suelto en R1 (H2 parpadea, la cinta se detiene).
  En el robot real: docs/robot/KRL (KUKAVARPROXY, variables JW_* en $config.dat y JW_CELDA.src).
