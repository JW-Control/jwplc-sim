[Arquitectura 06] Tablero de bomba con pantalla DWIN
  El JWPLC Basic manda una bomba por tiempo (contactor KM1 con confirmación por su auxiliar) y una pantalla
  táctil DWIN de 7" en la puerta del tablero (Modbus RTU por RS-485, librería JW_DWIN) muestra el estado,
  el tiempo restante y los arranques, y permite operar la bomba y ajustar el tiempo de marcha.
  Recorrido: Ejecutar → en la pantalla (esquema o Planta 3D) tocar MARCHA: KM1 cierra, la bomba gira, H1 se
  enciende y la barra avanza; PARO la detiene. AJUSTES → tocar el número para escribir el tiempo o usar − / +
  (de 5 en 5, se repite al mantener) → VOLVER. S1 en el tablero también arranca; al cumplir el tiempo para sola.
  Con la bomba en marcha, MARCHA y AJUSTES de la pantalla quedan desactivadas.
  Fallas para mostrar: cortar el cable del auxiliar KM1 13-14 (FALLA KM1: H2 rojo y la pantalla en rojo; se
  repone con PARO o S0) · quitar la alimentación de la pantalla o cortar A/B (el PLC sigue con los pulsadores;
  al volver, la pantalla regresa a su página).
